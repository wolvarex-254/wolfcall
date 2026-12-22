// Rebuild engine/wasm/engine.wasm from the gzip+base64 chunks when it is
// missing (fresh git clones do not carry the binary — see ENGINE.md).
// Runs automatically via prepublishOnly so `npm publish` from a clone
// always ships the real .wasm.
import { existsSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmPath = join(root, 'engine', 'wasm', 'engine.wasm');

if (existsSync(wasmPath)) {
    console.log('ensure-wasm: engine.wasm already present');
    process.exit(0);
}

let b64 = '';
for (let i = 0; ; i++) {
    try {
        const part = await import(pathToFileURL(join(root, 'engine', 'wasm', 'chunks', `part-${String(i).padStart(2, '0')}.js`)).href);
        b64 += part.default;
    } catch {
        break;
    }
}
if (!b64) {
    console.error('ensure-wasm: engine.wasm missing and no base64 chunks found');
    process.exit(1);
}
writeFileSync(wasmPath, gunzipSync(Buffer.from(b64, 'base64')));
console.log('ensure-wasm: rebuilt engine/wasm/engine.wasm from chunks');
