import type { EventEmitter } from 'node:events'
import type { Readable } from 'node:stream'
import type { WASocket } from 'wolfsocket'
import type {
	AudioPlayer,
	Call,
	CallEndReason,
	CallManager,
	CallManagerOptions,
	IncomingCall,
	VideoPlayer
} from './vendor/baileys-voip/dist/index.js'

// Everything upstream exports, except createCallManager (wolfcall's cached
// version below replaces it so helpers and direct users share one manager).
export {
	CallManager,
	IncomingCall,
	type CallManagerOptions,
	type CallMediaOptions,
	type GroupCallNotice,
	type GroupCallOptions,
	type JoinCallLinkOptions,
	type MissedCallInfo,
	type MissedCallReason,
	Call,
	CallStatus,
	type CallKind,
	type CallReaction,
	type CallState,
	type CallEndReason,
	type CallStats,
	type VideoOptions,
	type CallEngineEvent,
	type CallLink,
	type CallLinkPreview,
	type CallMedia,
	type GroupCallDevice,
	type GroupCallParticipant,
	type GroupCallRoster,
	type GroupCallState,
	type ScreenShareState,
	type VideoState,
	type WaitingRoom,
	type WaitingRoomUser,
	CallReceiver,
	SpeakingMap,
	type EndBehavior,
	AudioPlayer,
	AudioPlayerStatus,
	createAudioPlayer,
	type AudioPlayerState,
	type CreateAudioPlayerOptions,
	AudioResource,
	createAudioResource,
	StreamType,
	type CreateAudioResourceOptions,
	createVideoFileWriter,
	createVideoResource,
	VIDEO_CLOCK_RATE,
	VIDEO_CODEC,
	VideoResource,
	VideoStreamType,
	type CreateVideoResourceOptions,
	type VideoFileWriter,
	type VideoFileWriterOptions,
	type VideoFrame,
	createVideoPlayer,
	VideoPlayer,
	VideoPlayerStatus,
	type CreateVideoPlayerOptions,
	type VideoPlayerState,
	VideoReceiver,
	type ReceivedVideoFrame,
	type VideoReceiverOptions,
	type VideoSubscribeOptions,
	AnnexBSplitter,
	joinNalUnits,
	NalUnitType,
	nalType,
	splitAccessUnits,
	splitNalUnits,
	spsCodec,
	type AccessUnit,
	type AnnexBSplitterOptions,
	entersState,
	FRAME_MS,
	FRAME_SAMPLES,
	SAMPLE_RATE,
	createNodeDatachannelDialer,
	createBrowserDatachannelDialer,
	createUdpDialer,
	type RelayDialer,
	type RelayEndpoint,
	type RelayChannel,
	type RelayEvents,
	type RelayDialerOptions,
	type RelaySendStats
} from './vendor/baileys-voip/dist/index.js'

/** The CallManager for this socket, created on first use and cached. */
export declare function getCallManager(sock: WASocket, options?: CallManagerOptions): CallManager

/** Same as getCallManager: one cached manager per socket. */
export declare function createCallManager(sock: WASocket, options?: CallManagerOptions): CallManager

/**
 * Normalize a call target to a user jid. Accepts a full jid, an international
 * number, or a local number starting with 0 (replaced by `defaultCountryCode`,
 * default '254').
 */
export declare function normalizeCallJid(target: string, defaultCountryCode?: string): string

export interface VideoCallOptions {
	/** Sent video width. Default 640. */
	width?: number
	/** Sent video height. Default 360. */
	height?: number
	/** Sent video frame rate. Default 15. */
	fps?: number
	/** Target video bitrate in bits per second. Default 600 kbit/s. */
	bitrate?: number
}

export interface InitiateCallOptions {
	/**
	 * File path, URL or readable stream played to whoever answers
	 * (FFmpeg-decoded). With `videoSource`, overrides the video file's audio
	 * track; `false` plays the video silent.
	 */
	audioSource?: string | Readable | false
	/**
	 * File path, URL or readable stream played as video (picture + audio
	 * track) to whoever answers. Makes it a video call; encoding needs
	 * FFmpeg built with libx264.
	 */
	videoSource?: string | Readable
	/** Sent-video shape; see VideoCallOptions. */
	video?: VideoCallOptions
	/** Hang up this long after connecting, even if audio is still playing. */
	durationMs?: number
	/** Hang up if nobody answers within this long. Default 60000; 0 disables. */
	ringTimeoutMs?: number
	/** Country code for local numbers starting with 0. Default '254'. */
	defaultCountryCode?: string
	/** Passed to createCallManager when the manager is first created. */
	managerOptions?: CallManagerOptions
}

export interface AnswerAndPlayOptions {
	audioSource?: string | Readable | false
	/** Answer with video and play this file (picture + audio track). */
	videoSource?: string | Readable
	video?: VideoCallOptions
	durationMs?: number
	/** Give up waiting for an incoming call after this long. */
	timeoutMs?: number
	/** Return false to leave a ringing call for someone else. */
	filter?: (incoming: IncomingCall) => boolean
	managerOptions?: CallManagerOptions
}

/**
 * Handle returned by initiateCall / answerAndPlay.
 * Events: 'ringing' | 'incoming' (IncomingCall) | 'connected' |
 *         'ended' (CallEndReason | undefined) | 'error' (Error)
 */
export interface WolfCallHandle extends EventEmitter {
	/** The vendored Call, once placed/answered. */
	call: Call | null
	/** The audio player feeding the call, once connected with audio. */
	player: AudioPlayer | null
	/** The video player feeding the call, once connected with a videoSource. */
	videoPlayer: VideoPlayer | null
	hangup(): Promise<void>
	/** answerAndPlay only: stop waiting for an incoming call. */
	cancel?: () => void
}

/**
 * Songcall / videocall: place a 1:1 call and play `audioSource` (voice) or
 * `videoSource` (video call, picture + audio track) to whoever answers.
 * Hangs up when the media finishes or `durationMs` elapses.
 */
export declare function initiateCall(sock: WASocket, target: string, options?: InitiateCallOptions): WolfCallHandle

/**
 * Videocall: place a 1:1 video call and play `videoSource` to whoever
 * answers. Same handle and options as initiateCall; videoSource required.
 */
export declare function initiateVideoCall(
	sock: WASocket,
	target: string,
	options: InitiateCallOptions & { videoSource: string | Readable }
): WolfCallHandle

/**
 * Answer the next incoming call and play `audioSource` into it.
 * Each call to answerAndPlay consumes exactly one incoming call.
 */
export declare function answerAndPlay(sock: WASocket, options?: AnswerAndPlayOptions): WolfCallHandle
