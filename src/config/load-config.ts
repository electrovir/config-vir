import {assertWrapValidShape, type Shape} from 'object-shape-tester';
import {parseConfigContents, type ParseConfigParams} from './parse-config.js';

/**
 * Params for {@link loadConfig}.
 *
 * @category Internal
 */
export type LoadConfigParams<ConfigShape extends Shape> = ParseConfigParams & {
    /** The shape that the parsed config file must adhere to. */
    configShape: ConfigShape;
};

/**
 * Load a config file and validate it against `configShape`. The file type is inferred from the
 * path's extension unless `fileType` is set.
 *
 * A JS or TS config is only executed once per process (or browser page), so later calls don't see
 * changes to its file.
 *
 * @category Main
 * @throws FailedToLoadConfigError if the file's raw contents failed to load.
 * @throws FailedToParseConfigError if a JSON, YAML, or TOML file failed to parse.
 * @throws ShapeMismatchError if the parsed config does not match `configShape`.
 */
export async function loadConfig<const ConfigShape extends Shape>({
    configShape,
    ...params
}: Readonly<LoadConfigParams<ConfigShape>>): Promise<ConfigShape['runtimeType']> {
    return assertWrapValidShape(
        await parseConfigContents(params),
        configShape,
        undefined,
        `Invalid config file: '${String(params.configPath)}'.`,
    );
}
