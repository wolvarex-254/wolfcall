// Trusted-contact (tc) token helpers for the wolfcall engine host adapter.
//
// The engine (based on baileys-voip, see ENGINE.md) imports
// `readTcToken` / `issueTcTokenIfNeeded` from
// Baileys 7.2+. wolfsocket implements the same token store internally
// (src/Utils/tc-token-utils.ts) but does not export those helpers, so wolfcall
// reimplements the two functions against wolfsocket's public sock surface:
//   - sock.authState.keys          ('tctoken' key store, keyed by LID jid)
//   - sock.signalRepository.lidMapping.getLIDForPN / getPNForLID
//   - sock.issuePrivacyTokens(jids, timestamp)
//   - sock.serverProps?.lidTrustedTokenIssueToLid (AB prop, when present)
//
// Bucket/expiry rules mirror wolfsocket's tc-token-utils so both layers agree
// on when a token is usable and when a fresh one is due.
import { isLidUser, jidNormalizedUser } from 'wolfsocket'

const TC_TOKEN_BUCKET_DURATION = 604800 // 7 days
const TC_TOKEN_NUM_BUCKETS = 4 // ~28-day rolling window

function isTcTokenExpired(timestamp) {
	if (timestamp === null || timestamp === undefined) return true
	const ts = typeof timestamp === 'string' ? parseInt(timestamp) : timestamp
	if (isNaN(ts)) return true
	const now = Math.floor(Date.now() / 1000)
	const currentBucket = Math.floor(now / TC_TOKEN_BUCKET_DURATION)
	const cutoffBucket = currentBucket - (TC_TOKEN_NUM_BUCKETS - 1)
	const cutoffTimestamp = cutoffBucket * TC_TOKEN_BUCKET_DURATION
	return ts < cutoffTimestamp
}

function shouldSendNewTcToken(senderTimestamp) {
	if (senderTimestamp === undefined) return true
	const now = Math.floor(Date.now() / 1000)
	const currentBucket = Math.floor(now / TC_TOKEN_BUCKET_DURATION)
	const senderBucket = Math.floor(senderTimestamp / TC_TOKEN_BUCKET_DURATION)
	return currentBucket > senderBucket
}

/** wolfsocket stores tc tokens under the contact's LID jid when known. */
async function resolveStorageJid(sock, jid) {
	const user = jidNormalizedUser(jid)
	if (isLidUser(user)) return user
	try {
		const lid = await sock.signalRepository.lidMapping.getLIDForPN(user)
		return lid ?? user
	} catch {
		return user
	}
}

/**
 * The stored tc token for `jid`, if any and not expired.
 * Matches the VoipHost.readToken contract: Promise<Uint8Array | undefined>.
 */
export async function readTcToken(sock, jid) {
	try {
		const storageJid = await resolveStorageJid(sock, jid)
		const data = await sock.authState.keys.get('tctoken', [storageJid])
		const entry = data?.[storageJid]
		if (!entry?.token?.length || entry.timestamp === undefined || isTcTokenExpired(entry.timestamp)) {
			return undefined
		}
		return entry.token instanceof Uint8Array ? entry.token : new Uint8Array(entry.token)
	} catch {
		return undefined
	}
}

/**
 * Issue a tc token to `jid` when wolfsocket's own rules say one is due.
 * Matches the VoipHost.issueToken contract: never throws.
 *
 * Note: wolfsocket's message-send flow also stores the token WhatsApp returns
 * and maintains a pruning index; that bookkeeping is not on the public sock
 * surface, so this shim only records senderTimestamp (the dedupe state).
 * The returned token gets stored by wolfsocket on the next message exchange.
 */
export async function issueTcTokenIfNeeded(sock, jid) {
	try {
		const storageJid = await resolveStorageJid(sock, jid)
		const data = await sock.authState.keys.get('tctoken', [storageJid])
		const entry = data?.[storageJid]
		if (!shouldSendNewTcToken(entry?.senderTimestamp)) return

		// Mirror wolfsocket's issuance-jid resolution (AB prop 14303).
		let issueJid = jidNormalizedUser(jid)
		const issueToLid = sock.serverProps?.lidTrustedTokenIssueToLid
		if (issueToLid && !isLidUser(issueJid)) {
			issueJid = storageJid
		} else if (!issueToLid && isLidUser(issueJid)) {
			const pn = await sock.signalRepository.lidMapping.getPNForLID(issueJid).catch(() => null)
			if (pn) issueJid = pn
		}

		const issueTimestamp = Math.floor(Date.now() / 1000)
		await sock.issuePrivacyTokens([issueJid], issueTimestamp)

		const current = await sock.authState.keys.get('tctoken', [storageJid])
		await sock.authState.keys.set({
			tctoken: {
				[storageJid]: {
					...current?.[storageJid],
					senderTimestamp: issueTimestamp
				}
			}
		})
	} catch {
		// Best-effort: a failed token issuance must never break a call.
	}
}
