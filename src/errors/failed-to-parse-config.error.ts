import {combineErrorMessages} from '@augment-vir/common';

/**
 * An error thrown when a JSON, YAML, or TOML config file's contents failed to parse.
 *
 * @category Error
 */
export class FailedToParseConfigError extends Error {
    public override readonly name = 'FailedToParseConfigError';

    constructor(
        public readonly configPath: string,
        cause: unknown,
    ) {
        super(combineErrorMessages(`Failed to parse config file: '${configPath}'.`, cause), {
            cause,
        });
    }
}
