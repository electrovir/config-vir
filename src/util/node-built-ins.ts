/**
 * Imports Node.js built-ins without letting bundlers statically link them into browser builds,
 * which can never take the code paths that need them.
 *
 * @category Internal
 */
export async function importNodeBuiltIns() {
    const fs: typeof import('node:fs/promises') = await import(
        [
            'node:',
            'fs/promises',
        ].join('')
    );
    const module: typeof import('node:module') = await import(
        [
            'node:',
            'module',
        ].join('')
    );
    const path: typeof import('node:path') = await import(
        [
            'node:',
            'path',
        ].join('')
    );
    const url: typeof import('node:url') = await import(
        [
            'node:',
            'url',
        ].join('')
    );
    return {
        fs,
        module,
        path,
        url,
    };
}
