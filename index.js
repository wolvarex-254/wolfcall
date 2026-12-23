// wolfcall — WhatsApp voice calls for wolfsocket.
//
// Thin facade over wolfcall's calling engine (engine/, based on
// baileys-voip/whatsapp-rust — see ENGINE.md and NOTICE for credits).
// Everything the engine exports is re-exported as-is; on top
// of that, wolfcall adds the songcall-shaped helpers:
//
//   const call = initiateCall(sock, '0713046497', { audioSource: './song.mp3' })
//   call.on('ringing', () => ...)
//   call.on('connected', () => ...)   // music starts playing
//   call.on('ended', reason => ...)
//   call.on('error', err => ...)
//
//   const vcall = initiateVideoCall(sock, '0713046497', { videoSource: './clip.mp4' })
//   // video call playing the file (picture + its audio track) to whoever answers
//
//   const answer = answerAndPlay(sock, { audioSource: './hello.mp3' })
//
// One CallManager per socket is created lazily and cached; when the socket
// reconnects with a new sock object, a new manager is created for it.
import { EventEmitter } from 'node:events'
import {
	AudioPlayerStatus,
	CallStatus,
	createAudioPlayer,
	createAudioResource,
	createCallManager as createVendoredCallManager,
	createVideoPlayer,
	createVideoResource,
	VideoPlayerStatus
} from './engine/index.js'
import { createAutoDialer } from './lib/transport.js'

export { createAutoDialer, selectTransport } from './lib/transport.js'

export {
	AnnexBSplitter,
	AudioPlayer,
	AudioPlayerStatus,
	AudioResource,
	Call,
	CallManager,
	CallReceiver,
	CallStatus,
	createAudioPlayer,
	createAudioResource,
	createBrowserDatachannelDialer,
	createNodeDatachannelDialer,
	createUdpDialer,
	createVideoFileWriter,
	createVideoPlayer,
	createVideoResource,
	entersState,
	FRAME_MS,
	FRAME_SAMPLES,
	IncomingCall,
	joinNalUnits,
	NalUnitType,
	nalType,
	SAMPLE_RATE,
	SpeakingMap,
	splitAccessUnits,
	splitNalUnits,
	spsCodec,
	StreamType,
	VIDEO_CLOCK_RATE,
	VIDEO_CODEC,
	VideoPlayer,
	VideoPlayerStatus,
	VideoReceiver,
	VideoResource,
	VideoStreamType
} from './engine/index.js'

const managers = new WeakMap()

/**
 * The CallManager for this socket, created on first use and cached.
 * `options` (e.g. a custom dialRelay) only apply when the manager is created.
 * Two managers on one socket would double-ingest call stanzas, so wolfcall
 * always returns the same manager per sock object.
 */
export function getCallManager(sock, options = {}) {
	let manager = managers.get(sock)
	if (!manager) {
		// Default relay transport is 'auto': native UDP when the relay gave
		// no auth_token (Android identity — view-once + calls on one
		// session), WebRTC data channel when it did (web identity). A
		// caller-supplied dialRelay always wins. See lib/transport.js.
		const { transport, onTransport, ...rest } = options
		manager = createVendoredCallManager(sock, {
			...rest,
			dialRelay: rest.dialRelay ?? createAutoDialer({ transport, onTransport })
		})
		managers.set(sock, manager)
	}
	return manager
}

/** Same as getCallManager: one cached manager per socket. */
export function createCallManager(sock, options) {
	return getCallManager(sock, options)
}

/**
 * Normalize a call target to a user jid. Accepts a full jid
 * ('254713046497@s.whatsapp.net', '123@lid'), an international number
 * ('+254 713 046 497'), or a local number starting with 0, in which case
 * `defaultCountryCode` (default '254', Kenya) replaces the leading 0.
 */
export function normalizeCallJid(target, defaultCountryCode = '254') {
	if (typeof target !== 'string' || !target.trim()) {
		throw new Error('initiateCall: target must be a phone number or jid')
	}
	const trimmed = target.trim()
	if (trimmed.includes('@')) return trimmed
	let digits = trimmed.replace(/\D/g, '')
	if (digits.startsWith('00')) digits = digits.slice(2)
	if (digits.startsWith('0')) digits = defaultCountryCode + digits.slice(1)
	if (digits.length < 7) throw new Error(`initiateCall: "${target}" is not a valid phone number`)
	return `${digits}@s.whatsapp.net`
}

const DEFAULT_VIDEO = { width: 640, height: 360, fps: 15 }

function playMediaIntoCall(handle, call, { audioSource, videoSource, video, durationMs }) {
	// A video file's own audio track plays unless audioSource says otherwise:
	// audioSource: false means silent video, a path/URL overrides the track.
	const effectiveAudio = audioSource === false ? undefined : (audioSource ?? videoSource)
	let finished = false
	let durationTimer
	const finish = () => {
		if (finished) return
		finished = true
		clearTimeout(durationTimer)
		call.hangup().catch(() => {})
	}
	if (durationMs) durationTimer = setTimeout(finish, durationMs)

	if (effectiveAudio) {
		const player = createAudioPlayer()
		handle.player = player
		call.subscribe(player)
		player.on('stateChange', (_oldState, newState) => {
			if (newState.status === AudioPlayerStatus.Idle) finish()
		})
		player.on('error', err => {
			handle.emit('error', err)
			finish()
		})
		player.play(createAudioResource(effectiveAudio))
	}
	if (videoSource) {
		const player = createVideoPlayer()
		handle.videoPlayer = player
		call.subscribe(player)
		player.on('stateChange', (_oldState, newState) => {
			if (newState.status === VideoPlayerStatus.Idle) finish()
		})
		player.on('error', err => {
			handle.emit('error', err)
			finish()
		})
		player.play(createVideoResource(videoSource, { ...DEFAULT_VIDEO, ...video }))
	}
	if (!effectiveAudio && !videoSource && !durationMs) {
		// Plain call with nothing to play and no cap: runs until either side hangs up.
	}
}

function wireHandle(handle, call, media) {
	handle.call = call
	let settled = false
	const end = reason => {
		if (settled) return
		settled = true
		handle.emit('ended', reason)
	}
	call.on('ringing', () => handle.emit('ringing'))
	call.on('active', () => {
		handle.emit('connected')
		playMediaIntoCall(handle, call, media)
	})
	call.on('ended', (_oldState, newState) => end(newState?.endReason))
	handle.hangup = () => call.hangup()
	if (call.status === CallStatus.Ringing) handle.emit('ringing')
	if (call.status === CallStatus.Active) call.emit('active')
	if (call.status === CallStatus.Ended) end(call.state?.endReason)
	return handle
}

/**
 * Songcall / videocall: place a 1:1 call and play media to whoever answers.
 * `audioSource` plays sound (voice call); `videoSource` makes it a video
 * call playing the file's picture plus its audio track (override the track
 * with `audioSource`, or silence it with `audioSource: false`). Sources are
 * file paths, URLs or streams, decoded with FFmpeg; video encoding needs
 * FFmpeg built with libx264. Hangs up when the media finishes or
 * `durationMs` (counted from connect) elapses.
 *
 * Returns an EventEmitter handle immediately:
 *   'ringing' | 'connected' | 'ended' (reason) | 'error' (err)
 * with .call (the engine Call, once placed), .player, .videoPlayer
 * and .hangup().
 *
 * Options: { audioSource, videoSource, video: { width = 640, height = 360,
 *            fps = 15, bitrate }, durationMs, ringTimeoutMs = 60000,
 *            defaultCountryCode = '254', transport = 'auto', managerOptions }
 * transport: 'auto' picks native UDP for Android-identity sessions (no
 * relay auth_token) and the WebRTC data channel for web identity;
 * 'native' / 'webrtc' force one. See lib/transport.js.
 * Without any source it is a plain voice call (you send no media).
 */
export function initiateCall(sock, target, options = {}) {
	const {
		audioSource,
		videoSource,
		video,
		durationMs,
		ringTimeoutMs = 60_000,
		defaultCountryCode,
		transport,
		managerOptions
	} = options
	const handle = new EventEmitter()
	handle.call = null
	handle.player = null
	handle.videoPlayer = null
	handle.hangup = async () => {}
	;(async () => {
		const jid = normalizeCallJid(target, defaultCountryCode)
		const manager = getCallManager(sock, { transport, ...managerOptions })
		const call = await manager.place(
			jid,
			videoSource ? { video: true, fps: video?.fps ?? DEFAULT_VIDEO.fps } : undefined
		)
		wireHandle(handle, call, { audioSource, videoSource, video, durationMs })
		if (ringTimeoutMs) {
			const timer = setTimeout(() => {
				if (call.status !== CallStatus.Active && call.status !== CallStatus.Ended) {
					call.hangup().catch(() => {})
				}
			}, ringTimeoutMs)
			call.on('ended', () => clearTimeout(timer))
			call.on('active', () => clearTimeout(timer))
		}
	})().catch(err => handle.emit('error', err))
	return handle
}

/**
 * Videocall: place a 1:1 video call and play `videoSource` (picture + its
 * audio track) to whoever answers. Same handle and options as initiateCall;
 * `videoSource` is required.
 */
export function initiateVideoCall(sock, target, options = {}) {
	if (!options.videoSource) {
		const handle = new EventEmitter()
		handle.call = null
		handle.player = null
		handle.videoPlayer = null
		handle.hangup = async () => {}
		process.nextTick(() =>
			handle.emit('error', new Error('initiateVideoCall: options.videoSource is required'))
		)
		return handle
	}
	return initiateCall(sock, target, options)
}

/**
 * Answer the next incoming call and play `audioSource` into it, hanging up
 * when the audio finishes or `durationMs` elapses. One at a time: each call
 * to answerAndPlay consumes exactly one incoming call.
 *
 * Returns an EventEmitter handle:
 *   'incoming' (IncomingCall) | 'connected' | 'ended' (reason) | 'error' (err)
 * with .cancel() to stop waiting, .call and .hangup() once answered.
 *
 * Options: { audioSource, videoSource, video, durationMs, timeoutMs,
 *            filter, managerOptions }
 * With `videoSource` the call is answered with video and the file plays
 * (picture + audio track, as in initiateCall); answering a voice call
 * with video fails, so filter on `incoming.isVideo` if that matters.
 * `filter(incoming)` returning false leaves that call ringing for someone else.
 */
export function answerAndPlay(sock, options = {}) {
	const { audioSource, videoSource, video, durationMs, timeoutMs, filter, transport, managerOptions } = options
	const handle = new EventEmitter()
	handle.call = null
	handle.player = null
	handle.videoPlayer = null
	handle.hangup = async () => {}
	const manager = getCallManager(sock, { transport, ...managerOptions })
	let timer
	const cleanup = () => {
		clearTimeout(timer)
		manager.off('incoming', onIncoming)
	}
	const onIncoming = async incoming => {
		if (filter && !filter(incoming)) return
		cleanup()
		handle.emit('incoming', incoming)
		try {
			const call = await incoming.accept(videoSource ? { video: true } : undefined)
			wireHandle(handle, call, { audioSource, videoSource, video, durationMs })
		} catch (err) {
			handle.emit('error', err)
		}
	}
	manager.on('incoming', onIncoming)
	if (timeoutMs) {
		timer = setTimeout(() => {
			cleanup()
			handle.emit('error', new Error('answerAndPlay: timed out waiting for an incoming call'))
		}, timeoutMs)
	}
	handle.cancel = cleanup
	return handle
}
