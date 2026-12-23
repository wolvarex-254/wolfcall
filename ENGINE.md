# wolfcall engine

`engine/` is wolfcall's calling engine: call signaling, the call state
machine, SRTP/RTP/RTCP, STUN, MLow + Opus codecs, H.264 packetization,
players/resources/receiver, and the relay dialers. The facade in `index.js`
(songcall / videocall / answer-and-play helpers) sits on top of it;
`lib/shims.js` holds wolfcall's tc-token helpers.

## Origin and credits

The engine is based on **baileys-voip 0.1.3** (MIT), the official Baileys
calling package by Rajeh Taher/WhiskeySockets (`packages/voip` in
https://github.com/WhiskeySockets/Baileys, npm `baileys-voip`), adapted to
run on wolfsocket instead of Baileys 7.2+. Its calling stack is
[whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) (MIT) compiled to
WebAssembly. Upstream's MIT license ships unmodified at `engine/LICENSE`;
see also `NOTICE`. Full credit to both projects — wolfcall's contribution is
the wolfsocket host adaptation and the facade, not the calling stack.

## Layout

```
engine/
  *.js / *.d.ts        engine modules (manager, call, host adapter, players…)
  relay/               media-relay dialers (node-datachannel, browser, UDP)
  LICENSE              upstream baileys-voip MIT license, unmodified
  wasm/
    glue.js / glue.d.ts   wasm-bindgen glue for the calling stack
    engine.wasm           whatsapp-rust calling stack (~4.1 MB, npm tarballs)
    chunks/part-*.js      gzip+base64 copy of engine.wasm (git clones)
```

Upstream's interactive call tester (`dist/tester/`) was not taken — it is
the only part that imports `baileys` to create its own socket, plus
`ws`/`qrcode-terminal`. Upstream `README.md`/`DESIGN.md`/`package.json`
were not taken either; wolfcall has its own.

One string keeps its upstream name on purpose: the glue's
`"./baileys_voip_bg.js"` import-module key. That name is embedded in
`engine.wasm` itself, so the key must match it exactly or the module fails
to instantiate. Renaming it would require rebuilding the WASM from
whatsapp-rust.

## Adaptations from upstream (complete list)

1. **`engine/baileys-host.js` — import repoint.** The single runtime import
   from `'baileys'` (15 helpers) is split:
   - 13 helpers import from `'wolfsocket'` instead — wolfsocket exports all
     of them publicly: `assertMeId`, `decodeBinaryNode`, `DEF_TAG_PREFIX`,
     `encodeBinaryNode`, `encodeSignedDeviceIdentity`, `isHostedLidUser`,
     `isHostedPnUser`, `isLidUser`, `isPnUser`, `jidDecode`, `jidEncode`,
     `jidNormalizedUser`, `transferDevice`.
   - `readTcToken` / `issueTcTokenIfNeeded` import from `../lib/shims.js`.
     wolfsocket has the same trusted-contact token store internally
     (`src/Utils/tc-token-utils.ts`) but does not export these two helpers,
     so wolfcall reimplements them against wolfsocket's public sock surface
     (`authState.keys`, `signalRepository.lidMapping`,
     `issuePrivacyTokens`). See `lib/shims.js` header for details.
   A header comment in the file marks the adaptation.
2. **`engine/baileys-host.js` — `isConnected`.** Upstream:
   `sock.getStatus() === 'open' && ws.isOpen`. wolfsocket has no
   `sock.getStatus()`, so it is `ws.isOpen` only.
3. **`engine/baileys-host.d.ts`, `engine/manager.d.ts` — type import.**
   `import type { WASocket } from 'baileys'` → `from 'wolfsocket'`
   (wolfsocket exports a `WASocket` type).
4. **`engine/baileys-host.js` — Buffer coercion.** The engine hands call-key
   plaintext/ciphertext as `Uint8Array`; wolfsocket's libsignal requires a
   `Buffer` (`Expected Buffer instead of: Uint8Array`, found live
   2026-12-22). `encryptForDevices` and `decrypt` wrap with `Buffer.from()`.
   Baileys 7.2 coerces internally, upstream doesn't need this.
5. **`engine/wasm.js` — base64 WASM fallback.** See "WASM transport" below.
6. **Relay transport auto-selection (facade, not engine).** Upstream ships
   both relay dialers (data channel + native UDP in `engine/relay/`) but
   defaults the manager to the data channel; Android-identity sessions
   receive no relay `<auth_token>`, so that bind is never answered and
   media never connects. wolfcall's facade (`lib/transport.js`) defaults
   to `transport: 'auto'`: native UDP when the endpoint ufrag is the long
   relay-token fallback, data channel when it is a real auth_token.
   Engine logic unchanged.

Plus naming/layout only: upstream `dist/` became `engine/`, `pkg/` became
`engine/wasm/` (`baileys_voip.js` → `glue.js`, `baileys_voip_bg.wasm` →
`engine.wasm`, `wasm-b64/` → `chunks/`), log tags read `wolfcall-engine`,
and internal import paths were updated to match. No engine logic changed.

Call stanzas go through `sock.setCallStanzaHandler` when the socket provides
it (wolfsocket 1.1.2+, Baileys 7.2+): the engine decides each stanza's ack and
sends its typed ack alone. On older wolfsocket the engine falls back to
tapping `CB:call`, where the core's generic ack and the engine's typed ack
both go out, which upstream tolerates. No configuration either way — the
engine's tap picks the handler up automatically when present.

## Refreshing from upstream

```sh
mkdir -p /tmp/baileys-voip-new && cd /tmp/baileys-voip-new
npm pack baileys-voip@<version>
tar -xzf baileys-voip-<version>.tgz
cd ~/workspace/wolfcall
rm -rf engine
mkdir -p engine/wasm/chunks
cp -r /tmp/baileys-voip-new/package/dist/. engine/
rm -rf engine/tester
cp /tmp/baileys-voip-new/package/LICENSE engine/LICENSE
cp /tmp/baileys-voip-new/package/pkg/baileys_voip.js engine/wasm/glue.js
cp /tmp/baileys-voip-new/package/pkg/baileys_voip.d.ts engine/wasm/glue.d.ts
cp /tmp/baileys-voip-new/package/pkg/baileys_voip_bg.wasm engine/wasm/engine.wasm
```

Then re-apply adaptations 1–5 above and the naming/layout renames
(`engine/wasm.js` + `engine/wasm.d.ts` glue paths, glue's `@ts-self-types`
and default wasm URL, `wolfcall-engine` log tags), regenerate the base64
chunks (below), grep the tree for `'baileys'` imports (only comments/strings
should remain), run `node --check` on every JS file, and update the version
noted above and in `NOTICE`.

## WASM transport (git vs npm)

The 4.1MB `engine/wasm/engine.wasm` binary cannot be pushed through the
GitHub app API (UTF-8 only, request-size capped), so git carries it as
gzip+base64 text chunks in `engine/wasm/chunks/part-*.js` (400KB each).
`engine/wasm.js` tries the real `.wasm` first and falls back to joining,
decoding and gunzipping the chunks, so git clones work as-is.
npm tarballs ship the real `.wasm` and exclude the chunks
(`files` negation in package.json). On refresh, regenerate the chunks:

```sh
node -e "const fs=require('fs'),zlib=require('zlib');const b64=zlib.gzipSync(fs.readFileSync('engine/wasm/engine.wasm'),{level:9}).toString('base64');const total=Math.ceil(b64.length/400000);fs.rmSync('engine/wasm/chunks',{recursive:true,force:true});fs.mkdirSync('engine/wasm/chunks',{recursive:true});for(let i=0,n=0;i<b64.length;i+=400000,n++)fs.writeFileSync('engine/wasm/chunks/part-'+String(n).padStart(2,'0')+'.js','// gzip+base64 chunk '+(n+1)+'/'+total+' of engine.wasm — see ENGINE.md\nexport default \''+b64.slice(i,i+400000)+'\'\n')"
```
