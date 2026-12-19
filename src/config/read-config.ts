import {
    isRuntimeEnv,
    RuntimeEnv,
    type PartialWithUndefined,
    type RequireExactlyOne,
} from '@augment-vir/common';
import {FailedToLoadConfigError} from '../errors/failed-to-load-config.error.js';
import {importNodeBuiltIns} from '../util/node-built-ins.js';

/**
 * Determine what type of read should be used to load this config path.
 *
 * @category Internal
 */
export function determineReadSource(configPath: string): RequireExactlyOne<{
    fetch: string;
    readFilePath: string;
    readFileUrl: URL;
}> {
    /** In browsers, we can never read from the file system, so always try to fetch. */
    if (isRuntimeEnv(RuntimeEnv.Web)) {
        return {
            fetch: configPath,
        };
    }

    const url = URL.parse(configPath);
    if (url?.protocol === 'http:' || url?.protocol === 'https:') {
        return {
            fetch: url.href,
        };
    } else if (url?.protocol === 'file:') {
        return {
            readFileUrl: url,
        };
    } else {
        return {
            readFilePath: configPath,
        };
    }
}

/**
 * Load a config file's raw string contents, either from fetching a URL or reading a local file.
 *
 * @category Internal
 * @throws FailedToLoadConfigError if anything fails
 */
export async function loadRawConfigContents(
    configPath: string,
    options?:
        | PartialWithUndefined<{
              /** Optional fetch override. */
              fetchOverride: typeof globalThis.fetch;
          }>
        | undefined,
) {
    try {
        const readSource = determineReadSource(configPath);

        if (readSource.fetch) {
            const response = await (options?.fetchOverride || globalThis.fetch)(readSource.fetch);

            if (!response.ok) {
                throw new Error(`Failed to fetch config, HTTP ${response.status}.`);
            }

            return await response.text();
        } else {
            const readFrom = readSource.readFileUrl || readSource.readFilePath;

            if (!readFrom) {
                throw new Error('Failed to determine config read source.');
            }

            const {fs} = await importNodeBuiltIns();

            return await fs.readFile(readFrom, 'utf8');
        }
    } catch (error) {
        throw new FailedToLoadConfigError(configPath, error);
    }
}
