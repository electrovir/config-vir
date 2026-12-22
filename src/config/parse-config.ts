import {assertWrap, check} from '@augment-vir/assert';
import {
    extractExtension,
    isRuntimeEnv,
    parseWithJson5,
    RuntimeEnv,
    safeSplit,
    type MaybePromise,
    type PartialWithUndefined,
    type UnknownObject,
} from '@augment-vir/common';
import {checkValidShape, defineShape, exactShape, unknownShape} from 'object-shape-tester';
import {parse as parseTomlContents, TomlError, type TomlTable} from 'smol-toml';
import {type ScopedImport} from 'tsx/esm/api';
import {parse as parseYaml, YAMLError} from 'yaml';
import {FailedToParseConfigError} from '../errors/failed-to-parse-config.error.js';
import {importNodeBuiltIns} from '../util/node-built-ins.js';
import {ConfigFileType, deduceFileType, type ConfigParseOptions} from './file-type.js';
import {determineReadSource, loadRawConfigContents} from './read-config.js';

/** What a compiler emits for a module with a default export when it targets CommonJS. */
const compiledEsModuleShape = defineShape({
    __esModule: exactShape(true),
    default: unknownShape(),
});

/**
 * Smol-toml's overloads only include bigint in the result when `integersAsBigInt` is typed as
 * `true` or `'asNeeded'`, which `TomlParseOptions` isn't.
 */
const parseToml: (...args: Parameters<typeof parseTomlContents>) => TomlTable = parseTomlContents;

/**
 * A JS or TS config file's imported module.
 *
 * @category Internal
 */
export type ConfigModule = UnknownObject &
    PartialWithUndefined<{
        default: unknown;
    }>;

/**
 * Params for {@link parseConfigContents}.
 *
 * @category Internal
 */
export type ParseConfigParams = {
    /** Where to read the config file from. */
    configPath: string | URL;
} & PartialWithUndefined<{
    /**
     * By default, this is inferred from the config path. By setting this, you force the file to be
     * parsed with the given file type. JS and TS configs still need an extension that Node.js can
     * import.
     */
    fileType: ConfigFileType;
    parseOptions: PartialWithUndefined<ConfigParseOptions>;
    /**
     * Optional fetch override when loading a config via URL. It does not change which code runs for
     * a JS config: the browser's `import()` requests the config URL itself.
     */
    fetchOverride: typeof globalThis.fetch;
}>;

/**
 * Same as `loadConfig` but without validating the parsed contents against a shape. A JS or TS
 * config is only executed once per process (or browser page), so later calls don't see changes to
 * its file.
 *
 * @category Internal
 * @throws FailedToLoadConfigError if the file's raw contents failed to load.
 * @throws FailedToParseConfigError if a JSON, YAML, or TOML file failed to parse.
 */
export async function parseConfigContents({
    configPath,
    fileType,
    parseOptions,
    fetchOverride,
}: Readonly<ParseConfigParams>) {
    const loadPath = String(configPath);
    const resolvedFileType = fileType || deduceFileType(loadPath);

    if (!resolvedFileType) {
        throw new Error(`Unable to determine config file type from path: '${loadPath}'.`);
    }

    const configFileParser = configFileParsers[resolvedFileType];

    if ('importModule' in configFileParser) {
        return await loadExecutableConfigModule({
            configPath: loadPath,
            fetchOverride,
            importModule: configFileParser.importModule,
        });
    }

    const rawContents = await loadRawConfigContents(loadPath, {
        fetchOverride,
    });

    try {
        return await configFileParser.parseRawContents({
            rawContents,
            parseOptions,
        });
    } catch (error) {
        throw new FailedToParseConfigError(loadPath, configFileParser.removeConfigContents(error));
    }
}

async function loadExecutableConfigModule({
    configPath,
    fetchOverride,
    importModule,
}: Readonly<
    {
        configPath: string;
        importModule: (moduleImportPath: string) => Promise<ConfigModule>;
    } & PartialWithUndefined<{
        fetchOverride: typeof globalThis.fetch;
    }>
>) {
    const readSource = determineReadSource(configPath);
    if (!isRuntimeEnv(RuntimeEnv.Web) && readSource.fetch) {
        throw new Error(`Cannot execute remote JS or TS configs in Node.js: '${configPath}'.`);
    }
    /** Makes an unreadable config throw `FailedToLoadConfigError` instead of an import error. */
    await loadRawConfigContents(configPath, {
        fetchOverride,
    });
    const module = await importModule(
        readSource.fetch
            ? new URL(
                  configPath,
                  check.isDefined(globalThis.document)
                      ? document.baseURI
                      : globalThis.location.href,
              ).href
            : await createNodeModuleUrl(readSource),
    );
    const exported = 'default' in module ? module.default : module;

    /**
     * A config written with `export default` but compiled to CommonJS arrives as that compiled
     * module, its own default export one level further in.
     */
    return checkValidShape(exported, compiledEsModuleShape) ? exported.default : exported;
}

async function createNodeModuleUrl({
    readFilePath,
    readFileUrl,
}: Readonly<ReturnType<typeof determineReadSource>>) {
    const {fs, url} = await importNodeBuiltIns();
    /** Node.js resolves symlinks before calling the .es6 load hook, which compares URLs. */
    return url.pathToFileURL(
        await fs.realpath(readFilePath || url.fileURLToPath(assertWrap.isDefined(readFileUrl))),
    ).href;
}

async function importJavascriptConfigModule(moduleImportPath: string): Promise<ConfigModule> {
    if (!isRuntimeEnv(RuntimeEnv.Web)) {
        const {extension} = extractExtension(moduleImportPath);
        if (extension === '.jsx') {
            return await importTypescriptConfigModule(moduleImportPath);
        }
        if (extension === '.es6') {
            const {module} = await importNodeBuiltIns();
            if (!check.isFunction(module.registerHooks)) {
                return await import(moduleImportPath);
            }
            /** Node has no built-in module format for .es6 files. */
            const hooks = module.registerHooks({
                load(url, context, nextLoad) {
                    return nextLoad(
                        url,
                        url === moduleImportPath
                            ? {
                                  ...context,
                                  format: 'module',
                              }
                            : context,
                    );
                },
            });
            try {
                return await import(moduleImportPath);
            } finally {
                hooks.deregister();
            }
        }
    }
    return await import(moduleImportPath);
}

const typescriptNamespace = 'config-vir';

const typescriptImporter: {
    importer: Promise<ScopedImport> | undefined;
} = {
    importer: undefined,
};

/**
 * Don't use tsx's `tsImport` here: each call registers new `require` and loader hooks and never
 * removes them, so every later `require.resolve` in the process runs through one more layer per
 * config loaded until the stack overflows. One namespaced registration is shared instead.
 */
async function registerTypescriptImporter() {
    const esmApi: typeof import('tsx/esm/api') = await import(
        [
            'tsx',
            '/esm/api',
        ].join('')
    );
    const cjsApi: typeof import('tsx/cjs/api') = await import(
        [
            'tsx',
            '/cjs/api',
        ].join('')
    );

    /**
     * Node.js treats a `.ts` file with no `"type": "module"` package.json above it as CommonJS and
     * loads it through `require`, which the ESM registration alone does not hook: the import then
     * fails with "Cannot find module".
     */
    cjsApi.register({
        namespace: typescriptNamespace,
    });
    return esmApi.register({
        namespace: typescriptNamespace,
    }).import;
}

async function importTypescriptConfigModule(moduleImportPath: string): Promise<ConfigModule> {
    if (isRuntimeEnv(RuntimeEnv.Web)) {
        throw new Error('Cannot execute TS configs in a browser.');
    }

    typescriptImporter.importer ||= registerTypescriptImporter();
    return await (
        await typescriptImporter.importer
    )(moduleImportPath, import.meta.url);
}

/**
 * How each config file type is loaded: JS and TS configs are executed as modules, and the rest are
 * parsed from their raw text.
 *
 * @category Internal
 */
export const configFileParsers = {
    [ConfigFileType.Js]: {
        /** JS configs are executed. */
        importModule: importJavascriptConfigModule,
    },
    [ConfigFileType.Ts]: {
        /** TS configs are executed. */
        importModule: importTypescriptConfigModule,
    },
    [ConfigFileType.Json]: {
        /** Parse JSON contents. */
        parseRawContents(this: void, {rawContents}): unknown {
            return parseWithJson5(rawContents);
        },
        /** Replaces JSON5 errors that quote the config. */
        removeConfigContents(this: void, error) {
            return error instanceof SyntaxError
                ? new Error(
                      error.message.replace(/invalid character '.*' at/s, 'invalid character at'),
                  )
                : error;
        },
    },
    [ConfigFileType.Toml]: {
        /** Parse TOML contents. */
        parseRawContents(this: void, {rawContents, parseOptions}) {
            return parseToml(rawContents, parseOptions?.toml);
        },
        /** Replaces TOML errors that quote the config. */
        removeConfigContents(this: void, error) {
            return error instanceof TomlError
                ? new Error(
                      `${
                          safeSplit({
                              value: error.message,
                              splitter: '\n',
                          })[0]
                      } at line ${error.line}, column ${error.column}.`,
                  )
                : error;
        },
    },
    [ConfigFileType.Yaml]: {
        /** Parse YAML contents. */
        parseRawContents(this: void, {rawContents, parseOptions}): unknown {
            return parseYaml(rawContents, {
                /** Warnings quote the config's contents. */
                logLevel: 'error',
                ...parseOptions?.yaml,
            });
        },
        /** Replaces YAML errors that quote the config. */
        removeConfigContents(this: void, error) {
            if (error instanceof YAMLError) {
                const position = error.linePos?.[0];
                const location = position
                    ? ` at line ${position.line}, column ${position.col}`
                    : '';
                return new Error(`Invalid YAML: ${error.code}${location}.`);
            } else if (error instanceof ReferenceError) {
                /** The yaml package throws this for aliases with no anchor and for too many aliases. */
                return new Error('Unresolved or excessive YAML aliases.');
            } else {
                return error;
            }
        },
    },
} as const satisfies Record<
    ConfigFileType,
    | {
          importModule: (moduleImportPath: string) => Promise<ConfigModule>;
      }
    | {
          parseRawContents: (
              this: void,
              params: Readonly<
                  {
                      rawContents: string;
                  } & PartialWithUndefined<{
                      parseOptions: PartialWithUndefined<ConfigParseOptions>;
                  }>
              >,
          ) => MaybePromise<unknown>;
          /**
           * Parsers quote the config in their errors, which would put any secrets in it into logs.
           * This returns an error without those quotes.
           */
          removeConfigContents: (this: void, error: unknown) => unknown;
      }
>;
