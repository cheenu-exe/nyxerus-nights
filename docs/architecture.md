# Architecture

Vercel Next.js -> Render FastAPI (HTTPS/WSS) -> PostgreSQL and Supabase Auth.
Browser -> Cloudflare R2 via signed GET URLs for browser-native private files. External videos and private MKV/AVI use an authenticated, scoped range proxy; these streams consume backend bandwidth.
Browser -> browser WebRTC mesh, with optional TURN relay. Signaling travels over authenticated room WebSockets.

## Synchronization
Server stores room position, status, speed, revision and timestamp. Playback commands require host authorization and the current revision. Clients estimate clock offset using ping/pong, seek for larger drift and use bounded rate correction for small drift. Reconnecting clients receive persisted state. Buffering is local by default; optional group-wait pauses and resumes when all reporting viewers are ready.

## Security
Supabase token validation, role checks, private R2 bucket, authorized media uploads, verified email and high-entropy room codes and host-authorized direct invite links, persistent per-room removal markers, WebSocket origin and member checks, input validation, limited chat/signal event rates and signed playback capabilities. The current single-instance design should gain centralized rate limits, monitoring, stronger upload isolation and abuse controls before public multi-tenant scale.

The direct /room/CODE page asks the signed-in viewer to confirm joining; it never returns a room snapshot or a media URL to a nonmember. Personal history records media authorization and does not grant new playback access. Status, playhead drift and connection RTT are measured in the browser.

Scheduled shows store their UTC start, start marker and finish marker on the room; a single-worker scheduler checks persisted due shows once per second. A due show is anchored to its scheduled timestamp, not the first viewer arrival. Room membership and host checks are the same as for ordinary rooms.

External URLs are server-only, HTTPS and allowlisted; outbound connections pin validated public IP addresses and verify TLS hostname, and redirects are revalidated. Short-lived random media grants match one account, room and movie, and are checked on each new range request. They are bearer capabilities and cannot revoke already delivered bytes or a response in progress. No direct external source URL is returned to viewers.

REST API docs are available from the backend at /docs and /openapi.json.
