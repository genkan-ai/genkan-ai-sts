# Handoff Pack: Gemini Live STS MVP

- Date: 2026-07-22
- Repository: `genkan-ai/genkan-ai-sts`
- Branch: `codex/gemini-live-sts-mvp`
- Classification: Existing Eguino business / software MVP implementation
- Acceptance: Pending independent review

## Changes made

- Imported the stable GenkanAI Web MVP visual and resident-history foundation.
- Removed Groq/Whisper STT, chat-completions LLM, Fish Audio TTS, multipart audio upload, and generated-audio storage paths.
- Added Gemini Live API constrained ephemeral-token issuance with one use, 60-second start window, and 30-minute expiry.
- Added browser direct Live WebSocket, AudioWorklet microphone capture, 16 kHz PCM input, 24 kHz PCM playback queue, and barge-in cancellation.
- Added input/output transcription persistence without raw-audio persistence.
- Added `propose_visit_outcome` and server-side deterministic safety policy.
- Added playback-drain completion boundary and exactly-once resident notification.
- Rewrote API, environment configuration, README, requirements, architecture, and UI fidelity ledger for STS.

## Verification evidence

- `npm run check`: PASS
  - Biome: PASS
  - TypeScript: PASS
  - Vitest: 8 files / 12 tests PASS
  - Vite production build: PASS
- `npm audit`: 0 vulnerabilities after pinning `concurrently@9.2.4`.
- Real Gemini ephemeral token issuance: PASS. No token or API-key value logged.
- Real Gemini Live WebSocket smoke test: PASS; 14 audio chunks and output transcription received.
- Local `/api/health`: `ok`, database true, Gemini Live configured true.
- Browser DOM QA: visitor and resident views PASS; mobile 390 × 844 has no horizontal overflow; console error/warn 0.
- Secret scan: no API-key value found. `.env.local`, `.data`, build output, and model files are ignored.

## Unverified assumptions and risks

- Microphone permission was not accepted in the browser because that permission requires user confirmation. A real end-to-end spoken Japanese visit still needs independent manual testing.
- Gemini Live API and the selected model are Preview and may change without backward compatibility.
- Native audio cannot be fully inspected by Fastify before it is spoken; system instruction plus function-call policy reduces but does not eliminate unsafe-speech risk.
- Echo cancellation and barge-in quality depend on device, speaker volume, browser, and installation. Test with a real door-station-like acoustic path.
- The browser bundle is about 571 kB minified because the official SDK is included. Code-splitting is a follow-up performance improvement, not an MVP blocker.
- SQLite emits Node's experimental API warning.

## Rollback

- Revert this branch/commit in `genkan-ai-sts`; the original repository contained only README and LICENSE.
- No production service, external deployment, webhook, hardware, or database migration was changed.
- Local `.data/` can be deleted to reset development history; it is ignored by Git.

## Next decision for 琉伊 / Hermes Core

1. Independently review the diff and run `npm run check`.
2. Grant microphone permission in a controlled test browser and validate Japanese delivery, sales/collection, emergency, interruption, and timeout scenarios.
3. Decide whether Preview API risk is acceptable for the next prototype milestone.
4. If accepted, promote the implementation status through the normal Business Brain update process; this run did not edit Company OS or Business Brain.
