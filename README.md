# config-vir

Load and validate configuration files from local paths or URLs in Node.js or a browser.

-   JSON
-   YAML
-   TOML
-   JavaScript: Executed as an ES or CommonJS module, as Node.js treats the file (browsers only load ES modules). Because this executes real code, **only use trusted config files.**
-   TypeScript: Executed through `tsx` in Node.js and rejected in browsers. Because this executes real code, **only use trusted config files.**

Local filesystem paths work in Node.js, and URLs are fetched with `fetch`, including in browsers. JavaScript and TypeScript configs must be local files in Node.js. Node.js loads `.jsx` through `tsx`. Loading `.es6` files requires a Node.js version with `module.registerHooks` or a custom loader.

JavaScript and TypeScript configs are only executed once per process, or once per page in browsers. To see changes to one, load it in a new process or worker thread, or reload the page.

Reference docs: https://electrovir.github.io/config-vir

## Install

```sh
npm i config-vir
```

## Usage

Pass `loadConfig` a config path and an `object-shape-tester` shape. The config's file type is inferred from its extension.

<!-- example-link: src/readme-examples/load-config.example.ts -->

```TypeScript
import {defineShape} from 'object-shape-tester';
import {loadConfig} from 'config-vir';

const config = await loadConfig({
    configPath: './config.yaml',
    configShape: defineShape({
        apiUrl: '',
        retryCount: 0,
    }),
});
```

## Finding config files

`findConfigFile` looks in one directory for a config file with any extension `loadConfig` can parse. `findConfigFilesUpward` does the same in each directory from a start directory up to a stop directory, nearest first. Both throw a `MultipleConfigFilesError` when one directory has two matches, such as `settings.json` and `settings.yaml`. Both are Node.js only.

<!-- example-link: src/readme-examples/find-config.example.ts -->

```TypeScript
import {homedir} from 'node:os';
import {defineShape} from 'object-shape-tester';
import {findConfigFilesUpward, loadConfig} from 'config-vir';

const settingsPaths = await findConfigFilesUpward({
    startDirectory: process.cwd(),
    stopDirectory: homedir(),
    baseName: '.my-app/settings',
});

const settings = await Promise.all(
    settingsPaths.map(async (configPath) => {
        return await loadConfig({
            configPath,
            configShape: defineShape({
                retryCount: 0,
            }),
        });
    }),
);
```
