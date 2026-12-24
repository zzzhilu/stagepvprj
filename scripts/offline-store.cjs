// Compile only the local TS modules exercised by the offline tests.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '../src').replaceAll('\\', '/');
require.extensions['.ts'] = (module, file) => {
    const source = fs.readFileSync(file, 'utf8').replace(/from '@\//g, "from '" + root + "/");
    module._compile(ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, file);
};
