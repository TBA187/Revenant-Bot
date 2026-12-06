// Remove Tesseract's browser bundles from this Node-only install.
'use strict';

const { rmSync } = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');

const tesseractRequire = createRequire(require.resolve('tesseract.js'));
const tesseract = tesseractRequire('tesseract.js/package.json');
const corePackagePath = tesseractRequire.resolve('tesseract.js-core/package.json');
const core = tesseractRequire(corePackagePath);

// Recheck the Node worker's loader before trimming files from a different release.
if (tesseract.version === '7.0.0' && core.version === '7.0.0') {
    const coreDirectory = path.dirname(corePackagePath);
    const variants = ['', '-lstm', '-simd', '-simd-lstm', '-relaxedsimd', '-relaxedsimd-lstm'];
    for (const variant of variants) {
        rmSync(path.join(coreDirectory, 'tesseract-core' + variant + '.wasm.js'), { force: true });
    }
}
