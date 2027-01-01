# Nyxerus Nights

**Different worlds. Same vibe.**

Private synchronized watch rooms for original, licensed, or otherwise authorized media. A Next.js frontend, FastAPI coordinator, Supabase Auth/PostgreSQL, private Cloudflare R2 media, and WebRTC audio.

## Local setup
1. Provision a Supabase project, PostgreSQL database connection, and private R2 bucket. See [deployment](docs/deployment.md).
2. Copy the server settings in `.env.example` into `backend/.env`; use real values. Install Python 3.12+ and FFmpeg/FFprobe.
3. From backend: `python -m venv .venv`, activate it, `pip install -r requirements.txt`, `alembic upgrade head`, and `uvicorn app.main:app --reload --port 8000`.
4. Copy the NEXT_PUBLIC settings to `frontend/.env.local`, then run `npm install` and `npm run dev` from frontend.
5. Register and confirm your email. The Supabase-verified cheenu.exe@gmail.com account is the sole administrator and can upload a video that it has permission to share. Only the administrator may create and host rooms. The host can copy the private room code or its direct /room/CODE invite link. Verified, signed-in viewers enter the code or open the link and confirm entry; no recipient-specific invitation or room password is required. Viewers can browse sanitized title metadata but cannot manage the collection, become host, or request media outside an assigned active room. Host leave closes an ordinary room; a scheduled room may keep running while the host is away. Viewers can step out and rejoin until the room closes or their membership is removed. Share codes only with intended viewers, because anyone with a verified account and the code can join. Create a Theater room with a movie or a movie-free Lounge room with voice, text chat and reactions. The admin can switch room mode without creating another room. The collection includes actual FFprobe metadata, and each user sees only their personal recently opened theater activity.

## Checks
- Backend: `cd backend && python -m pytest`
- Frontend: `cd frontend && npm run typecheck && npm run build`
- Live verification requires configured Supabase, R2, compatible original media and browsers. External sources require reachable HTTPS byte ranges; arbitrary direct and Nextcloud hosts require the server allowlist. Never use commercial films without appropriate rights.
- Read [architecture](docs/architecture.md) and [media delivery](docs/media-delivery.md).

## Current limitations
One backend instance is required for in-memory WebSocket presence. Rooms expire after 24 hours, with playback and chat persisted. MP4/WebM/MOV use native playback; MKV/AVI use a WebAssembly/WebCodecs player when supported, without transcoding. Codec availability (including audio) varies by browser and hardware. Uploads use disk spooling and background R2 transfer with administrator-only progress and error reporting, so large uploads remain constrained by backend disk, initial request timeouts, and hosting limits; direct browser-to-R2 multipart upload is a future improvement. Playback is verified-account and room-member-only; signed URLs are bearer capabilities valid until expiration. TURN needs a configured server and short-lived credentials. Production integration, latency, reliability, and actual video playback must be verified with live credentials.

## Movie night features
- Host-only schedule creation, cancel and share. A persistent scheduled room starts on the shared server timeline even if nobody is present; after downtime it advances to the appropriate position and marks a completed screening finished. Render must remain available for timely delivery.
- Add an authorized external video from Drive, Dropbox, or a configured direct HTTPS/Nextcloud hostname. A bounded range check rejects HTML and nonseekable links. External durations are supplied by the administrator; external codecs and resolution are explicitly unknown unless inspected.
- Admin-only metadata editing/deletion, genre/year/rating, sanitized viewer catalog, and the MKV/AVI browser player. No sample movies are seeded. The existing lounge, real progress, verified account requirement and code-only entry are retained.
