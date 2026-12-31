# Architecture

Vercel Next.js -> Render FastAPI (HTTPS/WSS) -> PostgreSQL and Supabase Auth.
Browser -> Cloudflare R2 via signed GET URLs. R2 never sends normal playback through Render.
Browser -> browser WebRTC mesh, with optional TURN relay. Signaling travels over authenticated room WebSockets.

## Synchronization
Server stores room position, status, speed, revision and timestamp. Playback commands require host authorization and the current revision. Clients estimate clock offset using ping/pong, seek for larger drift and use bounded rate correction for small drift. Reconnecting clients receive persisted state. Buffering is local by default; optional group-wait pauses and resumes when all reporting viewers are ready.

## Security
Supabase token validation, role checks, private R2 bucket, authorized media uploads, verified email and high-entropy room codes, persistent per-room removal markers, WebSocket origin and member checks, input validation, limited chat/signal event rates and signed playback capabilities. The current single-instance design should gain centralized rate limits, monitoring, stronger upload isolation and abuse controls before public multi-tenant scale.

REST API docs are available from the backend at /docs and /openapi.json.
