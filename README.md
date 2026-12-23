# wolfcall

WhatsApp voice and video calls for [wolfsocket](https://github.com/wolvarex-254/wolfsocket):
call a number and play music to whoever answers (**songcall**), video-call
them and play a clip (**videocall**), answer incoming calls and play media
into them, plus group calls and call links.

Part of the WOLF TECH package family (wolfsocket, wolfbtns, wolfcarousel,
wolfmd, wolfcall). wolfcall's calling engine (`engine/`) is built on
[baileys-voip](https://github.com/WhiskeySockets/Baileys/tree/master/packages/voip)
— [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust)'s stack compiled
to WebAssembly — adapted to wolfsocket. See [ENGINE.md](./ENGINE.md) for how
the engine is put together and [NOTICE](./NOTICE) for credits.

## Install

```sh
npm install wolfcall wolfsocket node-datachannel
```

- **wolfsocket** ^1.0.0 — peer dependency, your existing socket.
- **node-datachannel** >=0.33.6 — opens the WebRTC data-channel link to
  WhatsApp's media relay for web-identity sessions. Android-identity
  sessions (e.g. `Browsers.android(...)`, the identity view-once reveal
  needs) get no relay `auth_token`, so wolfcall dials the relay over
  native UDP instead — the way the official apps do — and needs no
  node-datachannel. Transport is automatic per call; force it with
  `transport: 'native' | 'webrtc'` on `initiateCall` / `answerAndPlay` /
  `createCallManager`. View-once and calls work on the same Android
  session.
- **FFmpeg** on `PATH` (or set `FFMPEG_PATH`) — decodes audio files
  (mp3/wav/anything) into the call; video also needs FFmpeg built with
  **libx264** for encoding. Raw s16le mono 16 kHz PCM needs no FFmpeg.
- Node.js >= 20. Outbound UDP must be allowed where you host (the media
  relay); check PaaS restrictions before deploying there.

## Songcall

```js
import { initiateCall } from 'wolfcall'

const call = initiateCall(sock, '0713046497', { audioSource: './home-by-nf.mp3' })

call.on('ringing', () => console.log('ringing...'))
call.on('connected', () => console.log('answered — music playing'))
call.on('ended', reason => console.log('call ended', reason))
call.on('error', err => console.error(err))
```

The target can be a local number (`0713046497`, country code defaults to
`254`, override with `defaultCountryCode`), an international number
(`+254 713 046 497`), or a full jid (`254713046497@s.whatsapp.net`, `...@lid`).
The call hangs up by itself when the audio finishes; pass `durationMs` to cap
it, `ringTimeoutMs` to give up sooner if nobody answers. `call.hangup()` ends
it any time. Without `audioSource` it is a plain voice call (you send silence).

## Videocall

```js
import { initiateVideoCall } from 'wolfcall'

const call = initiateVideoCall(sock, '0713046497', { videoSource: './clip.mp4' })

call.on('ringing', () => console.log('ringing...'))
call.on('connected', () => console.log('answered — video playing'))
call.on('ended', reason => console.log('call ended', reason))
call.on('error', err => console.error(err))
```

The file's picture and audio track both play; override the track with
`audioSource`, or silence it with `audioSource: false`. Sent video defaults
to 640x360 at 15 fps — tune with `video: { width, height, fps, bitrate }`.
`initiateCall` with a `videoSource` option does the same thing, and
`answerAndPlay(sock, { videoSource })` answers an incoming video call with
the clip. H.264 Constrained Baseline only; WhatsApp's AV1 video is not
supported.

## Answer and play

```js
import { answerAndPlay } from 'wolfcall'

const answer = answerAndPlay(sock, { audioSource: './hello.mp3' })
answer.on('incoming', incoming => console.log('call from', incoming.callerPn ?? incoming.caller))
answer.on('connected', () => console.log('answered — playing'))
answer.on('ended', reason => console.log('done', reason))
```

Each `answerAndPlay` consumes exactly one incoming call. Options:
`durationMs`, `timeoutMs` (stop waiting), `filter(incoming)` to skip callers.

## Full engine API

Everything the engine exports is re-exported: `createCallManager`,
`CallManager`, `Call`, `CallStatus`, `IncomingCall`, `createAudioPlayer`,
`createAudioResource`, `entersState`, group calls (`placeGroupCall`), call
links (`joinCallLink`, `createCallLink`), video players/receivers, and the
relay dialers. One manager per socket:

```js
import { createCallManager, CallStatus, entersState, createAudioPlayer, createAudioResource } from 'wolfcall'

const calls = createCallManager(sock)
calls.on('incoming', async incoming => {
  const call = await incoming.accept()
  const player = createAudioPlayer()
  call.subscribe(player)
  player.play(createAudioResource('./hello.mp3'))
})

const call = await calls.place('254713046497@s.whatsapp.net')
await entersState(call, CallStatus.Active, 30_000)
```

`createCallManager(sock)` and `getCallManager(sock)` return the same cached
manager wolfcall's helpers use — one manager per socket, always. When your
socket reconnects as a new object, a new manager is created for it.

## Notes

- Calls are end-to-end encrypted like normal WhatsApp calls; the call key is
  Signal-encrypted per device through wolfsocket's `signalRepository`.
- Group calls can be rejected with 427 on some accounts (upstream rough
  edge); 1:1 voice is the tested path.
- This is an unofficial WhatsApp client library. WhatsApp does not support
  third-party clients and accounts using them can be restricted or banned.
  Use it on numbers you can afford to lose, and don't spam-call people.

## Credits

- [baileys-voip](https://github.com/WhiskeySockets/Baileys/tree/master/packages/voip)
  by Rajeh Taher/WhiskeySockets (MIT) — the engine wolfcall's `engine/` is
  based on, see [ENGINE.md](./ENGINE.md).
- [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) (MIT) — the
  calling stack inside the WASM.
- wolfsocket by Briton Kiplangat (Silent Wolf) <WOLF TECH>.

## License

MIT — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
