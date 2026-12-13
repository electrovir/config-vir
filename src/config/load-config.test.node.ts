import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import Module, {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, relative} from 'node:path';
import {ShapeMismatchError, defineShape} from 'object-shape-tester';
import {testConfigPaths} from './file-paths.mock.js';
import {loadConfig} from './load-config.js';

type UpdatedConfigTestParams = {
    fileExtension: string;
    createContents: (source: string) => string;
    isModule?: boolean | undefined;
    useRelativePath?: boolean | undefined;
};

function createTypescriptConfigContents(source: string) {
    return `const configSource: string = '${source}';

export default {source: configSource};`;
}

async function testUpdatedConfig({
    createContents,
    fileExtension,
    isModule = false,
    useRelativePath = false,
}: Readonly<UpdatedConfigTestParams>) {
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
                configShape: defineShape({
                    source: '',
                }),
            }),
            {
                source: 'first',
            },
        );

        await writeFile(configFilePath, createContents('second'));
        assert.deepEquals(
            await loadConfig({
                configPath,
                configShape: defineShape({
                    source: '',
                }),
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
    it('loads and validates a local config file', async () => {
        assert.deepEquals(
            await loadConfig({
                configPath: testConfigPaths.json,
                configShape: defineShape({
                    source: '',
                }),
            }),
            {
                source: 'filesystem-json',
            },
        );
    });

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

    it('loads and validates a local TypeScript config file', async () => {
        assert.deepEquals(
            await loadConfig({
                configPath: testConfigPaths.ts,
                configShape: defineShape({
                    enabled: false,
                    source: '',
                }),
            }),
            {
                enabled: true,
                source: 'typescript',
            },
        );
    });

    it('reloads a changed local JavaScript config file', async () => {
        await testUpdatedConfig({
            fileExtension: 'mjs',
            createContents(source) {
                return `export default {source: '${source}'};`;
            },
        });
    });

    it('reloads a changed local TypeScript config file', async () => {
        await testUpdatedConfig({
            fileExtension: 'ts',
            createContents: createTypescriptConfigContents,
            isModule: true,
        });
    });

    it('adds no require hook per TypeScript config loaded', async () => {
        const configShape = defineShape({
            enabled: false,
            source: '',
        });
        await loadConfig({
            configPath: testConfigPaths.ts,
            configShape,
        });
        const resolveFilename = Reflect.get(Module, '_resolveFilename');
        await loadConfig({
            configPath: testConfigPaths.ts,
            configShape,
        });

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

    it('reloads a changed local CommonJS config file', async () => {
        await testUpdatedConfig({
            fileExtension: 'cjs',
            createContents(source) {
                return `module.exports = {source: '${source}'};`;
            },
        });
    });

    it('reloads a changed local CommonJS TypeScript config file', async () => {
        await testUpdatedConfig({
            fileExtension: 'cts',
            createContents(source) {
                return `module.exports = {source: '${source}'};`;
            },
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
