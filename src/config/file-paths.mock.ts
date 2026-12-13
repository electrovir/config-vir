import {join, resolve} from 'node:path';

const testFilesDirPath = resolve(import.meta.dirname, '..', '..', 'test-files');
export const testConfigPaths = {
    json: join(testFilesDirPath, 'local-config.json'),
    toml: join(testFilesDirPath, 'local-config.toml'),
    ts: join(testFilesDirPath, 'local-config.ts'),
    yaml: join(testFilesDirPath, 'local-config.yaml'),
};
