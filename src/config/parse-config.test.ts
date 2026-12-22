import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {FailedToParseConfigError} from '../errors/failed-to-parse-config.error.js';
import {ConfigFileType} from './file-type.js';
import {configFileParsers, parseConfigContents} from './parse-config.js';

function createFetchOverride(contents: string): typeof globalThis.fetch {
    return () => Promise.resolve(new Response(contents));
}

describe('file type parsers', () => {
    it('parses YAML contents', async () => {
        assert.deepEquals(
            await configFileParsers[ConfigFileType.Yaml].parseRawContents({
                rawContents: 'enabled: true\nname: config\n',
            }),
            {
                enabled: true,
                name: 'config',
            },
        );
    });

    it('includes bigint in the TOML result type when requested', () => {
        const parsed = configFileParsers[ConfigFileType.Toml].parseRawContents({
            rawContents: 'count = 1',
            parseOptions: {
                toml: {
                    integersAsBigInt: true,
                },
            },
        });
        assert.strictEquals(parsed.count, 1n);
    });

    it('parses TOML contents', () => {
        assert.deepEquals(
            configFileParsers[ConfigFileType.Toml].parseRawContents({
                rawContents: '[config]\nenabled = true\nname = "config"\n',
            }),
            {
                config: {
                    enabled: true,
                    name: 'config',
                },
            },
        );
    });
});

describe(parseConfigContents.name, () => {
    it('parses JSON5 contents', async () => {
        const parsed = await parseConfigContents({
            configPath: 'https://example.com/config.json5',
            fetchOverride: createFetchOverride("{source: 'json5', // comment\n}"),
        });
        assert.tsType(parsed).equals<unknown>();
        assert.deepEquals(parsed, {
            source: 'json5',
        });
    });

    it('parses with a forced file type', async () => {
        assert.deepEquals(
            await parseConfigContents({
                configPath: 'https://example.com/config.txt',
                fileType: ConfigFileType.Yaml,
                fetchOverride: createFetchOverride('source: yaml\n'),
            }),
            {
                source: 'yaml',
            },
        );
    });

    it('passes parse options to the parser', async () => {
        assert.deepEquals(
            await parseConfigContents({
                configPath: 'https://example.com/config.yaml',
                parseOptions: {
                    yaml: {
                        version: '1.1',
                    },
                },
                fetchOverride: createFetchOverride('enabled: yes\n'),
            }),
            {
                enabled: true,
            },
        );
    });

    it('rejects paths with an unknown file type', async () => {
        await assert.throws(
            parseConfigContents({
                configPath: 'https://example.com/config.txt',
                fetchOverride: createFetchOverride(''),
            }),
            {
                matchMessage: 'Unable to determine config file type',
            },
        );
    });

    it('wraps parse failures', async () => {
        await assert.throws(
            parseConfigContents({
                configPath: 'https://example.com/config.json',
                fetchOverride: createFetchOverride('{'),
            }),
            {
                matchConstructor: FailedToParseConfigError,
            },
        );
    });

    [
        {
            fileType: ConfigFileType.Yaml,
            contents: 'token: "hidden-value',
        },
        {
            fileType: ConfigFileType.Yaml,
            contents: 'token: *hidden-value',
        },
        {
            fileType: ConfigFileType.Toml,
            contents: 'token = hidden-value',
        },
    ].forEach(({fileType, contents}) => {
        it(`leaves the config out of the error for ${contents}`, async () => {
            const error = await parseConfigContents({
                configPath: 'https://example.com/config',
                fileType,
                fetchOverride: createFetchOverride(contents),
            }).catch((caught: unknown) => caught);

            assert.instanceOf(error, FailedToParseConfigError);
            assert.isFalse(
                [
                    error.message,
                    String(error.cause),
                ]
                    .join('')
                    .includes('hidden-value'),
            );
        });
    });

    it('leaves the config out of JSON errors', async () => {
        await assert.throws(
            parseConfigContents({
                configPath: 'https://example.com/config.json',
                fetchOverride: createFetchOverride('{"token": hidden-value}'),
            }),
            {
                matchMessage: 'invalid character at 1:11',
            },
        );
    });

    it('rejects remote TS configs', async () => {
        await assert.throws(
            parseConfigContents({
                configPath: 'https://example.com/config.ts',
                fetchOverride: createFetchOverride('export default {};'),
            }),
            {
                matchMessage: 'Cannot execute',
            },
        );
    });
});
