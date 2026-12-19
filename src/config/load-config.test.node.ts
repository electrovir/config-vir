import {assert} from '@augment-vir/assert';
import {type PartialWithUndefined} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import Module, {createRequire} from 'node:module';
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

function createTypescriptConfigContents(source: string) {
    return `const configSource: string = '${source}';

export default {source: configSource};`;
}

async function testUpdatedConfig({
    createContents,
    fileExtension,
    isModule = false,
    useRelativePath = false,
}: Readonly<
    {
        fileExtension: string;
        createContents: (source: string) => string;
    } & PartialWithUndefined<{
        isModule: boolean;
        useRelativePath: boolean;
    }>
>) {
    const tempDirPath = await mkdtemp(join(tmpdir(), 'config-vir-'));
    const configFilePath = join(tempDirPath, `config.${fileExtension}`);
    const configPath = useRelativePath ? relative(process.cwd(), configFilePath) : configFilePath;

    try {
        if (isModule) {
            await writeFile(join(tempDirPath, 'package.json'), '{"type":"module"}');
        }

        await writeFile(configFilePath, createContents('first'));
        assert.deepEquals(
            await loadConfig({
                configPath,
                configShape: sourceShape,
            }),
            {
                source: 'first',
            },
        );

        await writeFile(configFilePath, createContents('second'));
        assert.deepEquals(
            await loadConfig({
                configPath,
                configShape: sourceShape,
            }),
            {
                source: 'second',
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
        it(`reloads a changed .${fileExtension} config file`, async () => {
            await testUpdatedConfig({
                fileExtension,
                createContents(source) {
                    return `export default {source: '${source}'};`;
                },
            });
        });
    });

    it('reloads a changed local TypeScript config file', async () => {
        await testUpdatedConfig({
            fileExtension: 'ts',
            createContents: createTypescriptConfigContents,
            isModule: true,
        });
    });

    it('reloads a changed local TypeScript config file with no package.json beside it', async () => {
        await testUpdatedConfig({
            fileExtension: 'ts',
            createContents: createTypescriptConfigContents,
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

    it('reloads a changed relative local TypeScript config file', async () => {
        await testUpdatedConfig({
            fileExtension: 'ts',
            createContents: createTypescriptConfigContents,
            isModule: true,
            useRelativePath: true,
        });
    });

    [
        'cjs',
        'cts',
    ].forEach((fileExtension) => {
        it(`reloads a changed CommonJS .${fileExtension} config file`, async () => {
            await testUpdatedConfig({
                fileExtension,
                createContents(source) {
                    return `module.exports = {source: '${source}'};`;
                },
            });
        });
    });

    it('keeps an unchanged local CommonJS config file cached', async () => {
        const tempDirPath = await mkdtemp(join(tmpdir(), 'config-vir-'));
        const configFilePath = join(tempDirPath, 'config.cjs');
        const evaluationCountSymbol = Symbol.for('config-vir-unchanged-config-test');

        try {
            Reflect.deleteProperty(globalThis, evaluationCountSymbol);
            await writeFile(
                configFilePath,
                `const evaluationCountSymbol = Symbol.for('${Symbol.keyFor(evaluationCountSymbol)}');
globalThis[evaluationCountSymbol] = (globalThis[evaluationCountSymbol] || 0) + 1;
module.exports = {evaluationCount: globalThis[evaluationCountSymbol]};`,
            );

            const configShape = defineShape({
                evaluationCount: 0,
            });
            const firstConfig = await loadConfig({
                configPath: configFilePath,
                configShape,
            });
            const secondConfig = await loadConfig({
                configPath: configFilePath,
                configShape,
            });

            assert.deepEquals(
                [
                    firstConfig,
                    secondConfig,
                    createRequire(import.meta.url)(configFilePath),
                ],
                [
                    {
                        evaluationCount: 1,
                    },
                    {
                        evaluationCount: 1,
                    },
                    {
                        evaluationCount: 1,
                    },
                ],
            );
        } finally {
            Reflect.deleteProperty(globalThis, evaluationCountSymbol);
            await rm(tempDirPath, {
                force: true,
                recursive: true,
            });
        }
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
