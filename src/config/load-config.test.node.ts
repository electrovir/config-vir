import {assert} from '@augment-vir/assert';
import {type PartialWithUndefined} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import Module from 'node:module';
import {tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import {ShapeMismatchError, defineShape} from 'object-shape-tester';
import {FailedToLoadConfigError} from '../errors/failed-to-load-config.error.js';
import {testConfigPaths} from './file-paths.mock.js';
import {loadConfig} from './load-config.js';

const sourceShape = defineShape({
    source: '',
});

const typescriptConfigShape = defineShape({
    enabled: false,
    source: '',
});

const typescriptConfigContents = `const configSource: string = 'temp';

export default {source: configSource};`;

async function testTempConfig({
    contents,
    directoryPrefix = 'config-vir-',
    fileExtension,
    isModule = false,
    useRelativePath = false,
}: Readonly<
    {
        fileExtension: string;
        contents: string;
    } & PartialWithUndefined<{
        directoryPrefix: string;
        isModule: boolean;
        useRelativePath: boolean;
    }>
>) {
    const tempDirPath = await mkdtemp(join(tmpdir(), directoryPrefix));
    const configFilePath = join(tempDirPath, `config.${fileExtension}`);
    const configPath = useRelativePath ? relative(process.cwd(), configFilePath) : configFilePath;

    try {
        if (isModule) {
            await writeFile(join(tempDirPath, 'package.json'), '{"type":"module"}');
        }

        await writeFile(configFilePath, contents);
        assert.deepEquals(
            await loadConfig({
                configPath,
                configShape: sourceShape,
            }),
            {
                source: 'temp',
            },
        );
    } finally {
        await rm(tempDirPath, {
            force: true,
            recursive: true,
        });
    }
}

describe(loadConfig.name, () => {
    it('wraps missing executable config errors', async () => {
        await assert.throws(
            loadConfig({
                configPath: join(testConfigPaths.json, '..', 'missing.mjs'),
                configShape: sourceShape,
            }),
            {
                matchConstructor: FailedToLoadConfigError,
            },
        );
    });

    it('preserves a false default export', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'config-vir-'));
        const configPath = join(directory, 'config.mjs');
        try {
            await writeFile(configPath, 'export default false;');
            assert.isFalse(
                await loadConfig({
                    configPath,
                    configShape: defineShape(false),
                }),
            );
        } finally {
            await rm(directory, {
                recursive: true,
                force: true,
            });
        }
    });

    it('loads and validates a local config file', async () => {
        assert.deepEquals(
            await loadConfig({
                configPath: testConfigPaths.json,
                configShape: sourceShape,
            }),
            {
                source: 'filesystem-json',
            },
        );
    });

    it('loads and validates a local YAML config file', async () => {
        assert.deepEquals(
            await loadConfig({
                configPath: testConfigPaths.yaml,
                configShape: sourceShape,
            }),
            {
                source: 'filesystem-yaml',
            },
        );
    });

    it('loads and validates a local TOML config file', async () => {
        assert.deepEquals(
            await loadConfig({
                configPath: testConfigPaths.toml,
                configShape: sourceShape,
            }),
            {
                source: 'filesystem-toml',
            },
        );
    });

    it('loads and validates a local TypeScript config file', async () => {
        assert.deepEquals(
            await loadConfig({
                configPath: testConfigPaths.ts,
                configShape: typescriptConfigShape,
            }),
            {
                enabled: true,
                source: 'typescript',
            },
        );
    });

    [
        'mjs',
        'jsx',
        'es6',
    ].forEach((fileExtension) => {
        it(`loads a .${fileExtension} config file`, async () => {
            await testTempConfig({
                fileExtension,
                contents: "export default {source: 'temp'};",
            });
        });
    });

    it('loads a local TypeScript config file', async () => {
        await testTempConfig({
            fileExtension: 'ts',
            contents: typescriptConfigContents,
            isModule: true,
        });
    });

    it('loads a local TypeScript config file with no package.json beside it', async () => {
        await testTempConfig({
            fileExtension: 'ts',
            contents: typescriptConfigContents,
        });
    });

    it('adds no require hook per TypeScript config loaded', async () => {
        const params = {
            configPath: testConfigPaths.ts,
            configShape: typescriptConfigShape,
        };
        await loadConfig(params);
        const resolveFilename = Reflect.get(Module, '_resolveFilename');
        await loadConfig(params);

        assert.strictEquals(Reflect.get(Module, '_resolveFilename'), resolveFilename);
    });

    [
        {
            fileExtension: 'json',
            contents: '{"source": "temp"}',
        },
        {
            fileExtension: 'mjs',
            contents: "export default {source: 'temp'};",
        },
    ].forEach((config) => {
        it(`loads a .${config.fileExtension} config file in a folder with # in its name`, async () => {
            await testTempConfig({
                ...config,
                directoryPrefix: 'config-vir#',
            });
        });
    });

    it('loads a relative local TypeScript config file', async () => {
        await testTempConfig({
            fileExtension: 'ts',
            contents: typescriptConfigContents,
            isModule: true,
            useRelativePath: true,
        });
    });

    [
        'cjs',
        'cts',
    ].forEach((fileExtension) => {
        it(`loads a CommonJS .${fileExtension} config file`, async () => {
            await testTempConfig({
                fileExtension,
                contents: "module.exports = {source: 'temp'};",
            });
        });
    });

    it('rejects a local config file that does not match its shape', async () => {
        await assert.throws(
            loadConfig({
                configPath: testConfigPaths.json,
                configShape: defineShape({
                    source: 0,
                }),
            }),
            {
                matchConstructor: ShapeMismatchError,
            },
        );
    });
});
