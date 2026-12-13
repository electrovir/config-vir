import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {defineShape} from 'object-shape-tester';
import {loadConfig} from './load-config.js';

describe(loadConfig.name, () => {
    it('loads and validates a config file from a URL', async () => {
        const configUrl = 'https://example.com/config.json';

        assert.deepEquals(
            await loadConfig({
                configPath: configUrl,
                configShape: defineShape({
                    source: '',
                }),
                fetchOverride(input) {
                    assert.strictEquals(input, configUrl);

                    return Promise.resolve(new Response('{"source":"fetch"}'));
                },
            }),
            {
                source: 'fetch',
            },
        );
    });
});
