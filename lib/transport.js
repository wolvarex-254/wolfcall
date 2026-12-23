// Relay transport selection: native UDP vs WebRTC data channel.
//
// WhatsApp's media relay has two doors:
//
//   - Web identity: the call ack's <relay> carries an <auth_token>. The
//     engine turns it into ICE credentials and the relay answers a
//     DTLS/SCTP data-channel bind (what WhatsApp Web does). This is the
//     node-datachannel dialer.
//   - Android identity: <relay> carries NO <auth_token>. The engine falls
//     back to the relay token itself as the ICE ufrag, and the relay never
//     answers that bind — calls ring, sit in "connecting", and media never
//     flows. The official Android/iOS apps instead send the engine's own
//     packets (STUN Allocate with the relay token, then SRTP/SRTCP) over
//     plain UDP. That is the engine's UDP dialer (engine/relay/udp.js),
//     and it is what lets view-once reveal (Android identity) and calls
//     work on the same session.
//
// The endpoint handed to a dialer does not say which case it is, but the
// iceUfrag gives it away: it is base64 of the raw token bytes. An
// auth_token is ~70 bytes (~96 base64 chars); the relay-token fallback is
// ~192-195 bytes (~256 base64 chars). Anything decoding past the threshold
// below is the fallback, so auto mode dials native UDP for it and the data
// channel otherwise.
//
// transport: 'auto' (default) | 'native' | 'webrtc'
//   native  always plain UDP (Android/iOS-style), no node-datachannel needed
//   webrtc  always the data channel (web-style), needs node-datachannel
//   auto    per-endpoint, by the ufrag rule above; if node-datachannel is
//           missing on a webrtc endpoint, falls back to native UDP rather
//           than failing the call outright.
import { createNodeDatachannelDialer } from '../engine/relay/node.js'
import { createUdpDialer } from '../engine/relay/udp.js'

/** Decoded ufrag bytes past which it is the relay-token fallback, not an auth_token. */
export const RELAY_TOKEN_UFRAG_MIN_BYTES = 120

function decodedLength(base64) {
	if (typeof base64 !== 'string' || !base64) return 0
	// Buffer.from(..., 'base64') tolerates junk; length is all we need.
	try {
		return Buffer.from(base64, 'base64').length
	} catch {
		return 0
	}
}

/**
 * Which transport an endpoint needs under 'auto': 'native' when the ufrag
 * is the long relay-token fallback (no auth_token — Android identity),
 * 'webrtc' when it is a real auth_token (web identity).
 */
export function selectTransport(endpoint) {
	return decodedLength(endpoint?.iceUfrag) > RELAY_TOKEN_UFRAG_MIN_BYTES
		? 'native'
		: 'webrtc'
}

/**
 * A RelayDialer that picks native UDP or the data channel per endpoint.
 * `options`: { transport = 'auto', timeoutMs, onSendStats, onTransport }
 * `onTransport(transport, endpoint)` is called once per dial, for logging.
 * Dialers are injectable for tests: { nativeDialer, webrtcDialer }.
 */
export function createAutoDialer(options = {}) {
	const {
		transport = 'auto',
		onTransport,
		nativeDialer = createUdpDialer(options),
		webrtcDialer = createNodeDatachannelDialer(options)
	} = options
	if (!['auto', 'native', 'webrtc'].includes(transport)) {
		throw new Error(`wolfcall: unknown transport "${transport}" (auto | native | webrtc)`)
	}
	return async (endpoint, events) => {
		const chosen = transport === 'auto' ? selectTransport(endpoint) : transport
		onTransport?.(chosen, endpoint)
		if (chosen === 'native') return nativeDialer(endpoint, events)
		try {
			return await webrtcDialer(endpoint, events)
		} catch (error) {
			// node-datachannel missing/unloadable: native UDP may still carry
			// the call (the engine's Allocate credentials are in-band), so try
			// it before giving up. Only in auto mode — explicit webrtc means
			// the caller wants the failure surfaced.
			if (transport === 'auto' && /node-datachannel/i.test(error?.message ?? '')) {
				onTransport?.('native', endpoint)
				return nativeDialer(endpoint, events)
			}
			throw error
		}
	}
}
