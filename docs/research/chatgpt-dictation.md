# ChatGPT Classic dictation — teardown

Target: `/Applications/ChatGPT Classic.app` (`com.openai.chat` 1.2026.184, arm64 Mach-O).
Feature code lives in the `ChatGPTWhisper` Swift module inside
`Contents/Frameworks/ChatGPT.framework/Versions/A/ChatGPT`.

Method: static only. `strings`, Swift type metadata, and a decoder for Swift
small-string immediates (MOVZ/MOVK sequences in `__TEXT,__text`). No runtime
hooking, no network capture, no code or assets copied.

## Components (from source paths / type names)

| Component | Role |
| --- | --- |
| `WhisperViewModel`, `WhisperRequest`, `Whisper` | UI state machine: idle → recording → transcribing → done/error |
| `SimpleRecorder` (`AVAudioRecorder`) | Batch path: records file, uploads after stop |
| `StreamingAudioRecorder` (`AVAudioEngine.installTap`) | Streaming path: live PCM frames to socket |
| `DefaultDictationStreamingSession` + `DictationStreamingWebSocketClient` | WebSocket session, subprotocol `chatgpt-dictation` |
| `API+SpeechToText` → `whisperSpeechToText(recordingData:language:…:filename:contentType:)` | Batch multipart upload (`audio/wav` / `audio/m4a`) |
| `DictationTranscriptionFallback.perform(primary:fallback:)` | Remote fails/times out → Apple on-device `SpeechTranscriber` |
| `DictationTranscriptionRetryConfig` | Retry policy for batch transcription |
| `CustomDictionaryStore` / `API+CustomDictionary` | User vocabulary list synced from server, fed to transcriber |
| `DictationSessionSummaryTracker`, `WhisperSessionTracker` | Analytics: latency, edited-after-dictation, auto-send |

## Streaming protocol (WebSocket)

Client → server: `session.start`, `audio.append`, `audio.flush`, `audio.clear`, `session.close`

Server → client: `session.started`, `session.updated`, `speech.started`, `speech.stopped`,
`transcript.delta`, `transcript.segment`, `transcript.final`, `transcript.failed`,
`asset.ready`, `asset.failed`, `session.error`

`session.start` config fields: `inputAudioFormat` (`pcm16`), `transcriptDeliveryMode`
(deltas vs `final_only`), `turn_detection` `server_vad` with `silenceDurationMs`,
`maxUtteranceDurationMs`, `maxBufferSizeBytes`.

`asset.ready` returns a server-side pointer to the recorded audio (`dictationAssetPointer`,
`dictationAssetTtl`) so retry/batch can reuse it without re-uploading.

## Behaviour

1. Start gesture: tap or press-and-hold (`dictationLongPressDuration` experiment). Push-to-talk mode supported.
2. Streaming enabled by flag (`chatgpt_ios_native_streaming_dictation_enabled`); model flag `chatgpt_dictation_gpt4o_transcribe`.
3. Streaming start/capture failure → silently drops to batch (`"Streaming dictation failed; falling back to batch transcription"`).
4. Batch failure → on-device `SpeechTranscriber` fallback (attempt/success/failure/timeout metrics).
5. Guards: `Recordings must be longer than 1s.`; 10-minute hard cap with auto-transcribe (`You've reached the 10-minute limit…`); empty-result error (`ChatGPT didn't quite catch that.`).
6. Mic errors classified: not granted / not available / in use by another app / cannot start.
7. End actions: insert transcript, send prompt (auto-send), cancel (with discard confirmation), show retry.
8. Recordings persisted to disk until transcription succeeds, then cleaned up (`performRecordingCleanUp`) — enables retry after network failure.
9. Dictation while typing: transcript inserted at cursor range (`dictationTextRange`), not replacing draft.

## Mapping to aiNad

| ChatGPT | aiNad today | Gap |
| --- | --- | --- |
| Streaming PCM16 over WebSocket, live deltas | cpal → WAV after release | No live text |
| Server VAD auto-stop | Manual release / 30 s cap | No silence auto-stop |
| Batch fallback, then on-device fallback | Local faster-whisper only | No layered fallback |
| Custom dictionary | `AINAD_STT_HOTWORDS` env | Not user-editable |
| <1 s reject, typed mic errors | Partial (`microphone_*` codes) | No min-length guard |
| Keep audio until success, retry | WAV deleted after attempt | No retry |

Do not call ChatGPT's private backend (`/backend-api/…`, `chatgpt-dictation` socket):
it needs ChatGPT session credentials, violates OpenAI terms, and can change without notice.
The public equivalent is the OpenAI Realtime API in transcription mode
(`gpt-4o-transcribe`, PCM16 24 kHz, `server_vad`, transcript delta/completed events) plus
`/v1/audio/transcriptions` for batch. Verify current event names against OpenAI docs at
implementation time.
