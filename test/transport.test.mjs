import assert from 'node:assert/strict'
import test from 'node:test'
import { createAutoDialer, selectTransport } from '../lib/transport.js'

const b64 = bytes => Buffer.alloc(bytes, 7).toString('base64')
// auth_token ~70 raw bytes; relay-token fallback ~192-195 raw bytes.
const webEndpoint = { ip: '1.2.3.4', port: 3478, iceUfrag: b64(70), icePwd: 'x' }
const androidEndpoint = { ip: '1.2.3.4', port: 3478, iceUfrag: b64(194), icePwd: 'x' }
const events = { onPacket() {}, onClose() {} }

test('selectTransport: auth_token ufrag -> webrtc, relay-token fallback -> native', () => {
	assert.equal(selectTransport(webEndpoint), 'webrtc')
	assert.equal(selectTransport(androidEndpoint), 'native')
	assert.equal(selectTransport({ iceUfrag: '' }), 'webrtc')
	assert.equal(selectTransport({}), 'webrtc')
	assert.equal(selectTransport(undefined), 'webrtc')
})

function fakeDialers(calls, { webrtcError } = {}) {
	return {
		nativeDialer: async () => (calls.push('native'), { send() {}, close() {} }),
		webrtcDialer: async () => {
			calls.push('webrtc')
			if (webrtcError) throw webrtcError
			return { send() {}, close() {} }
		}
	}
}

test('auto dialer routes per endpoint and reports transport', async () => {
	const calls = []
	const seen = []
	const dial = createAutoDialer({ ...fakeDialers(calls), onTransport: t => seen.push(t) })
	await dial(androidEndpoint, events)
	await dial(webEndpoint, events)
	assert.deepEqual(calls, ['native', 'webrtc'])
	assert.deepEqual(seen, ['native', 'webrtc'])
})

test('forced transport wins over endpoint shape', async () => {
	const calls = []
	await createAutoDialer({ transport: 'native', ...fakeDialers(calls) })(webEndpoint, events)
	await createAutoDialer({ transport: 'webrtc', ...fakeDialers(calls) })(androidEndpoint, events)
	assert.deepEqual(calls, ['native', 'webrtc'])
})

test('auto falls back to native when node-datachannel is missing', async () => {
	const calls = []
	const dial = createAutoDialer(fakeDialers(calls, {
		webrtcError: new Error('Could not load node-datachannel. Install it to use the Node relay dialer.')
	}))
	await dial(webEndpoint, events)
	assert.deepEqual(calls, ['webrtc', 'native'])
})

test('explicit webrtc surfaces node-datachannel failure; other errors propagate', async () => {
	const missing = new Error('Could not load node-datachannel.')
	await assert.rejects(
		createAutoDialer({ transport: 'webrtc', ...fakeDialers([], { webrtcError: missing }) })(webEndpoint, events),
		/node-datachannel/
	)
	await assert.rejects(
		createAutoDialer(fakeDialers([], { webrtcError: new Error('Relay ICE connection failed') }))(webEndpoint, events),
		/ICE/
	)
})

test('unknown transport rejected', () => {
	assert.throws(() => createAutoDialer({ transport: 'smoke-signal' }), /unknown transport/)
})
