// wolfcall — WhatsApp voice calls for wolfsocket.
//
// Thin facade over the vendored baileys-voip engine (vendor/baileys-voip/,
// see VENDORED.md). Everything upstream exports is re-exported as-is; on top
// of that, wolfcall adds the songcall-shaped helpers:
//
//   const call = initiateCall(sock, '0713046497', { audioSource: './song.mp3' })
//   call.on('ringing', () => ...)
//   call.on('connected', () => ...)   // music starts playing
//   call.on('ended', reason => ...)
//   call.on('error', err => ...)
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
	createCallManager as createVendoredCallManager
} from './vendor/baileys-voip/dist/index.js'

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
} from './vendor/baileys-voip/dist/index.js'

const managers = new WeakMap()

/**
 * The CallManager for this socket, created on first use and cached.
 * `options` (e.g. a custom dialRelay) only apply when the manager is created.
 * Two managers on one socket would double-ingest call stanzas, so wolfcall
 * always returns the same manager per sock object.
 */
export function getCallManager(sock, options) {
	let manager = managers.get(sock)
	if (!manager) {
		manager = createVendoredCallManager(sock, options)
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

function playIntoCall(call, audioSource, { durationMs, onEnded }) {
	const player = createAudioPlayer()
	const resource = createAudioResource(audioSource)
	call.subscribe(player)
	let durationTimer
	const finish = () => {
		clearTimeout(durationTimer)
		call.hangup().catch(() => {})
	}
	player.on('stateChange', (_oldState, newState) => {
		if (newState.status === AudioPlayerStatus.Idle) finish()
	})
	player.on('error', err => {
		onEnded?.(err)
		finish()
	})
	if (durationMs) durationTimer = setTimeout(finish, durationMs)
	player.play(resource)
	return player
}

function wireHandle(handle, call, { audioSource, durationMs }) {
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
		if (audioSource) {
			handle.player = playIntoCall(call, audioSource, {
				durationMs,
				onEnded: err => handle.emit('error', err)
			})
		} else if (durationMs) {
			setTimeout(() => call.hangup().catch(() => {}), durationMs)
		}
	})
	call.on('ended', (_oldState, newState) => end(newState?.endReason))
	handle.hangup = () => call.hangup()
	if (call.status === CallStatus.Ringing) handle.emit('ringing')
	if (call.status === CallStatus.Active) call.emit('active')
	if (call.status === CallStatus.Ended) end(call.state?.endReason)
	return handle
}

/**
 * Songcall: place a 1:1 voice call and play `audioSource` (file path, URL or
 * stream; decoded with FFmpeg) to whoever answers. Hangs up when the audio
 * finishes or `durationMs` (counted from connect) elapses.
 *
 * Returns an EventEmitter handle immediately:
 *   'ringing' | 'connected' | 'ended' (reason) | 'error' (err)
 * with .call (the vendored Call, once placed), .player and .hangup().
 *
 * Options: { audioSource, durationMs, ringTimeoutMs = 60000,
 *            defaultCountryCode = '254', managerOptions }
 * Without audioSource it is a plain voice call (you send no audio).
 */
export function initiateCall(sock, target, options = {}) {
	const { audioSource, durationMs, ringTimeoutMs = 60_000, defaultCountryCode, managerOptions } = options
	const handle = new EventEmitter()
	handle.call = null
	handle.player = null
	handle.hangup = async () => {}
	;(async () => {
		const jid = normalizeCallJid(target, defaultCountryCode)
		const manager = getCallManager(sock, managerOptions)
		const call = await manager.place(jid)
		wireHandle(handle, call, { audioSource, durationMs })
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
 * Answer the next incoming call and play `audioSource` into it, hanging up
 * when the audio finishes or `durationMs` elapses. One at a time: each call
 * to answerAndPlay consumes exactly one incoming call.
 *
 * Returns an EventEmitter handle:
 *   'incoming' (IncomingCall) | 'connected' | 'ended' (reason) | 'error' (err)
 * with .cancel() to stop waiting, .call and .hangup() once answered.
 *
 * Options: { audioSource, durationMs, timeoutMs, filter, managerOptions }
 * `filter(incoming)` returning false leaves that call ringing for someone else.
 */
export function answerAndPlay(sock, options = {}) {
	const { audioSource, durationMs, timeoutMs, filter, managerOptions } = options
	const handle = new EventEmitter()
	handle.call = null
	handle.player = null
	handle.hangup = async () => {}
	const manager = getCallManager(sock, managerOptions)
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
			const call = await incoming.accept()
			wireHandle(handle, call, { audioSource, durationMs })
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
