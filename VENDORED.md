# Vendored code: baileys-voip

`vendor/baileys-voip/` is a vendored copy of **baileys-voip 0.1.3** (MIT),
the official Baileys calling package from WhiskeySockets
(`packages/voip` in https://github.com/WhiskeySockets/Baileys, npm
`baileys-voip`). Its calling stack is
[whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) compiled to
WebAssembly (`pkg/baileys_voip_bg.wasm`, ~4.1 MB).

wolfcall's own code lives outside `vendor/` (`index.js`, `lib/shims.js`) so
upstream updates stay drop-in: replace `vendor/baileys-voip/` wholesale, then
re-apply the adaptations below.

## What was taken

From the npm tarball `baileys-voip-0.1.3.tgz`:

- `dist/` — all of it **except `dist/tester/`** (the interactive call-tester
  page/server; it is the only part that imports `baileys` to create its own
  socket, plus `ws`/`qrcode-terminal`).
- `pkg/` — `baileys_voip.js`, `baileys_voip.d.ts`, `baileys_voip_bg.wasm`.
- `LICENSE` — upstream MIT license, unmodified.

Not taken: `README.md`, `DESIGN.md`, `package.json` (wolfcall has its own).

## Adaptations (complete list)

1. **`dist/baileys-host.js` — import repoint.** The single runtime import
   from `'baileys'` (15 helpers) is split:
   - 13 helpers import from `'wolfsocket'` instead — wolfsocket exports all
     of them publicly: `assertMeId`, `decodeBinaryNode`, `DEF_TAG_PREFIX`,
     `encodeBinaryNode`, `encodeSignedDeviceIdentity`, `isHostedLidUser`,
     `isHostedPnUser`, `isLidUser`, `isPnUser`, `jidDecode`, `jidEncode`,
     `jidNormalizedUser`, `transferDevice`.
   - `readTcToken` / `issueTcTokenIfNeeded` import from
     `../../../lib/shims.js`. wolfsocket has the same trusted-contact token
     store internally (`src/Utils/tc-token-utils.ts`) but does not export
     these two helpers, so wolfcall reimplements them against wolfsocket's
     public sock surface (`authState.keys`, `signalRepository.lidMapping`,
     `issuePrivacyTokens`). See `lib/shims.js` header for details.
   A header comment in the file marks the adaptation.
2. **`dist/baileys-host.js` — `isConnected`.** Upstream:
   `sock.getStatus() === 'open' && ws.isOpen`. wolfsocket has no
   `sock.getStatus()`, so it is `ws.isOpen` only.
3. **`dist/baileys-host.d.ts`, `dist/manager.d.ts` — type import.**
   `import type { WASocket } from 'baileys'` → `from 'wolfsocket'`
   (wolfsocket exports a `WASocket` type).
4. **`dist/baileys-host.js` — Buffer coercion.** The engine hands call-key
   plaintext/ciphertext as `Uint8Array`; wolfsocket's libsignal requires a
   `Buffer` (`Expected Buffer instead of: Uint8Array`, found live
   2026-12-22). `encryptForDevices` and `decrypt` wrap with `Buffer.from()`.
   Baileys 7.2 coerces internally, upstream doesn't need this.
5. **`dist/wasm.js` — base64 WASM fallback.** See "WASM transport" below.

Nothing else in the vendor tree was changed. Call stanzas are tapped via
`CB:call` (upstream's documented fallback when `sock.setCallStanzaHandler`
is absent, as in wolfsocket today); wolfsocket's core sends its generic ack
and the engine sends its typed ack as well, which upstream tolerates.
Adding `setCallStanzaHandler` to wolfsocket later needs no wolfcall change —
the vendored tap picks it up automatically.

## How to refresh

```sh
mkdir -p /tmp/baileys-voip-new && cd /tmp/baileys-voip-new
npm pack baileys-voip@<version>
tar -xzf baileys-voip-<version>.tgz
rm -rf ~/workspace/wolfcall/vendor/baileys-voip
mkdir -p ~/workspace/wolfcall/vendor/baileys-voip
cp -r package/dist package/pkg package/LICENSE ~/workspace/wolfcall/vendor/baileys-voip/
rm -rf ~/workspace/wolfcall/vendor/baileys-voip/dist/tester
```

Then re-apply adaptations 1–5 above, grep the tree for `'baileys'` imports
(only comments/strings should remain), run `node --check` on every JS file,
and update the version noted at the top of this file and in `NOTICE`.

## WASM transport (git vs npm)

The 4.1MB `pkg/baileys_voip_bg.wasm` binary cannot be pushed through the
GitHub app API (UTF-8 only, request-size capped), so git carries it as
gzip+base64 text chunks in `pkg/wasm-b64/part-*.js` (400KB each).
`dist/wasm.js` tries the real `.wasm` first and falls back to joining,
decoding and gunzipping the chunks, so git clones work as-is.
npm tarballs ship the real `.wasm` and exclude the chunks
(`files` negation in package.json). On refresh, regenerate the chunks:

```sh
node -e "const fs=require('fs'),zlib=require('zlib');const b64=zlib.gzipSync(fs.readFileSync('vendor/baileys-voip/pkg/baileys_voip_bg.wasm'),{level:9}).toString('base64');fs.rmSync('vendor/baileys-voip/pkg/wasm-b64',{recursive:true,force:true});fs.mkdirSync('vendor/baileys-voip/pkg/wasm-b64',{recursive:true});for(let i=0,n=0;i<b64.length;i+=400000,n++)fs.writeFileSync('vendor/baileys-voip/pkg/wasm-b64/part-'+String(n).padStart(2,'0')+'.js','export default \''+b64.slice(i,i+400000)+'\'\n')"
```
