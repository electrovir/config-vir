import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {defineShape} from 'object-shape-tester';
import {loadConfig} from './load-config.js';

describe(loadConfig.name, () => {
    it('loads and validates a config file from a URL', async () => {
        const configUrl = 'https://example.com/config.json';

        const config = await loadConfig({
            configPath: configUrl,
            configShape: defineShape({
                source: '',
            }),
            fetchOverride(input) {
                assert.strictEquals(input, configUrl);

                return Promise.resolve(new Response('{"source":"fetch"}'));
            },
        });
        assert.tsType(config).equals<{
            source: string;
        }>();
        assert.deepEquals(config, {
            source: 'fetch',
        });
    });
});
