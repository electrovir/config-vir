import {combineErrorMessages} from '@augment-vir/common';

/**
 * An error thrown when a config file's raw contents could not be read or fetched.
 *
 * @category Error
 */
export class FailedToLoadConfigError extends Error {
    public override readonly name = 'FailedToLoadConfigError';

    constructor(
        public readonly configPath: string,
        cause: unknown,
    ) {
        super(
            combineErrorMessages(`Failed to load config file contents: '${configPath}'.`, cause),
            {
                cause,
            },
        );
    }
}
