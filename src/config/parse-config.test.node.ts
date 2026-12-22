import {assert} from '@augment-vir/assert';
import {wait} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {ConfigFileType} from './file-type.js';
import {parseConfigContents} from './parse-config.js';

describe(parseConfigContents.name, () => {
    it('does not print config contents in YAML warnings', async () => {
        const warnings: Error[] = [];
        function saveWarning(warning: Error) {
            warnings.push(warning);
        }

        process.on('warning', saveWarning);
        try {
            await parseConfigContents({
                configPath: 'https://example.com/config',
                fileType: ConfigFileType.Yaml,
                fetchOverride() {
                    return Promise.resolve(new Response('token: !custom hidden-value'));
                },
            });
            /** Node.js emits warnings asynchronously. */
            await wait({
                milliseconds: 0,
            });
        } finally {
            process.off('warning', saveWarning);
        }

        assert.isFalse(warnings.join('').includes('hidden-value'));
    });
});
