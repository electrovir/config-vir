import {assertWrap} from '@augment-vir/assert';
import {
    isRuntimeEnv,
    parseWithJson5,
    RuntimeEnv,
    type MaybePromise,
    type PartialWithUndefined,
    type RequireExactlyOne,
    type UnknownObject,
} from '@augment-vir/common';
import {parse as parseTomlContents, type TomlTable} from 'smol-toml';
import {type ScopedImport} from 'tsx/esm/api';
import {parse as parseYaml} from 'yaml';
import {FailedToParseConfigError} from '../errors/failed-to-parse-config.error.js';
import {importNodeBuiltIns} from '../util/node-built-ins.js';
import {ConfigFileType, deduceFileType, type ConfigParseOptions} from './file-type.js';
import {determineReadSource, loadRawConfigContents} from './read-config.js';

const parseToml: (...args: Parameters<typeof parseTomlContents>) => TomlTable = parseTomlContents;

const cachedNodeConfigModuleHashes = new WeakMap<object, string>();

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
     * parsed with the given file type.
     */
    fileType: ConfigFileType;
    parseOptions: PartialWithUndefined<ConfigParseOptions>;
    /** Optional fetch override when loading a config via URL. */
    fetchOverride: typeof globalThis.fetch;
}>;

/**
 * Same as `loadConfig` but without validating the parsed contents against a shape.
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
        throw new FailedToParseConfigError(loadPath, error);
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
    const nodeConfigFile = await resolveNodeConfigFile(configPath);
    const contents = await loadRawConfigContents(configPath, {
        fetchOverride,
    });
    const contentsHash = Array.from(
        new Uint8Array(
            await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(contents)),
        ),
    )
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    const moduleUrl = nodeConfigFile?.fileUrl || new URL(configPath, import.meta.url);

    /** The ES module cache is keyed by URL, so a new query makes a changed file load again. */
    moduleUrl.searchParams.set('config-vir-reload', contentsHash);

    const cachedConfigModule =
        nodeConfigFile?.configRequire.cache[nodeConfigFile.resolvedConfigPath];

    /**
     * CommonJS configs land in `require.cache`, keyed by file path and blind to the query above, so
     * a changed one must be evicted to load again.
     */
    if (
        nodeConfigFile &&
        cachedConfigModule &&
        cachedNodeConfigModuleHashes.get(cachedConfigModule) !== contentsHash
    ) {
        delete nodeConfigFile.configRequire.cache[nodeConfigFile.resolvedConfigPath];
    }

    const module = await importModule(moduleUrl.href);
    const loadedConfigModule =
        nodeConfigFile?.configRequire.cache[nodeConfigFile.resolvedConfigPath];

    if (loadedConfigModule) {
        cachedNodeConfigModuleHashes.set(loadedConfigModule, contentsHash);
    }

    return module.default || module;
}

/** Locates a config file on disk. Returns `undefined` in browsers, which have no file system. */
async function resolveNodeConfigFile(configPath: string) {
    if (isRuntimeEnv(RuntimeEnv.Web)) {
        return undefined;
    }

    const readSource = determineReadSource(configPath);

    if (readSource.fetch) {
        throw new Error(`Cannot execute remote JS or TS configs in Node.js: '${configPath}'.`);
    }

    const {module, path, url} = await importNodeBuiltIns();
    const configFilePath = path.resolve(
        readSource.readFilePath || url.fileURLToPath(assertWrap.isDefined(readSource.readFileUrl)),
    );
    const configRequire = module.createRequire(import.meta.url);

    return {
        fileUrl: url.pathToFileURL(configFilePath),
        configRequire,
        resolvedConfigPath: configRequire.resolve(configFilePath),
    };
}

async function importJavascriptConfigModule(moduleImportPath: string): Promise<ConfigModule> {
    return await import(moduleImportPath);
}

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
function getTypescriptImporter() {
    typescriptImporter.importer ??= import(
        [
            'tsx',
            '/esm/api',
        ].join('')
    ).then(({register}: typeof import('tsx/esm/api')) => {
        return register({
            namespace: 'config-vir',
        }).import;
    });
    return typescriptImporter.importer;
}

async function importTypescriptConfigModule(moduleImportPath: string): Promise<ConfigModule> {
    if (isRuntimeEnv(RuntimeEnv.Web)) {
        throw new Error('Cannot execute TS configs in a browser.');
    }

    return await (
        await getTypescriptImporter()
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
    },
    [ConfigFileType.Toml]: {
        /** Parse TOML contents. */
        parseRawContents(this: void, {rawContents, parseOptions}) {
            return parseToml(rawContents, parseOptions?.toml);
        },
    },
    [ConfigFileType.Yaml]: {
        /** Parse YAML contents. */
        parseRawContents(this: void, {rawContents, parseOptions}): unknown {
            return parseYaml(rawContents, parseOptions?.yaml);
        },
    },
} as const satisfies Record<
    ConfigFileType,
    RequireExactlyOne<{
        importModule: (moduleImportPath: string) => Promise<ConfigModule>;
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
    }>
>;
