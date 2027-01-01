# Deployment

## Supabase
Create a project and enable email authentication with Confirm email enabled (required for verified admin and viewer identities). Set the frontend site URL and allowed redirects. Use the dashboard's database connection string (a compatible direct or session-pooler URL) and keep it secret. Backend authentication validates tokens against Supabase Auth. The public/publishable key alone is not an admin credential; the sole owner identity is verified by Supabase and enforced server-side. Database schema is applied by Alembic. Use the database owner or a trusted backend role with appropriate table access; RLS and grants block direct browser access to app tables.

## Cloudflare R2
Create a private bucket with no public access. Create a bucket-limited S3 API token with object read/write. Set backend R2 variables. Configure CORS for the exact Vercel origin, methods GET/HEAD, request headers Range, and exposed headers Accept-Ranges, Content-Range, Content-Length, Content-Type, ETag. Signed URLs use the S3 API endpoint; no public custom-domain bypass. The frontend receives time-limited GET URLs only. Do not expose storage secrets.

## Render
Create a Docker web service using root backend and backend/Dockerfile. Copy render.yaml environment settings. Keep one instance and one worker initially. This private installation grants admin access only to the verified cheenu.exe@gmail.com identity, enforced by backend/app/security.py; old ADMIN_EMAILS variables are ignored. Never grant roles based on client-supplied email or metadata. Set FRONTEND_ORIGIN exactly, without trailing slash. The container runs Alembic before Uvicorn startup. Health endpoint: /health/ready. Check startup logs and database readiness. The signed-out frontend waits for /health/ready. Signed-in startup uses /api/bootstrap to validate the account and load the entire permission-filtered dashboard in one request (an older backend falls back to /api/auth/me and the separate dashboard reads). Startup reads have a shared 90-second deadline; the loader shows elapsed time and retry reasons rather than waiting indefinitely. Transient startup failures are retried with bounded backoff.

## Vercel
Import the repository, select frontend as the root, Next.js preset, set the three NEXT_PUBLIC variables. Set NEXT_PUBLIC_API_URL to the Render HTTPS URL. The frontend derives WSS URLs based on HTTPS. Confirm browser network calls and sign-up redirect behavior.

## Voice
STUN-only works on some networks. For restrictive NATs configure a coturn REST-auth shared secret, TURN_URL and TURN_SHARED_SECRET on the backend. Never place the secret on the frontend. The backend issues temporary room-authorized TURN credentials. Configure TLS and allowed network ports on the TURN provider.

## Acceptance checklist (run manually with actual configured services)
- Sign up, confirm email, sign in and sign out. Verify that only the configured administrator sees the movie library, upload, room creation and host room-code controls.
- Copy the room code and invite link from the host header, then join using both methods from other verified accounts. Check that wrong codes fail, an unverified account cannot join, ordinary accounts cannot create rooms, removed viewers cannot rejoin, and host leave closes the room.
- The latest code-entry migration rotates previously password-protected open room codes, preserving their members, chat and playback. Unprotected room codes remain unchanged.
- Upload a rights-cleared MP4 (H.264/AAC), check stored SHA-256, file size, metadata and seek requests returning 206.
- Join with three independent browser sessions; compare playback timestamps during play, pause, seek and reconnect.
- Check expired media URL recovery and rejection of room authorization for nonmembers.
- Check chat, microphone permission, voice signaling and TURN fallback on different networks.
- Test rejection of invalid state revisions, viewer control attempts and expired room codes.

## Midnight Lounge update
Deploy the latest Render backend first (it applies migration 0003_room_modes automatically), then redeploy Vercel. The migration adds optional room names and allows movie-free rooms without changing existing room records. Test a lounge with two joined users, switch to a selected authorized movie and back to lounge, and verify that ordinary viewers cannot switch modes. Chat and voice use the existing membership-authorized connections. The new voice presence and reactions are ephemeral.

## Upload troubleshooting

Uploads are acknowledged with HTTP 202 after the server stages the incoming file. Video inspection, transfer to R2, and database recording run in a background task in the same Render worker. The frontend polls a private, administrator-only progress endpoint and can recover the outcome if the upload response is lost. A successful first progress bar only indicates that the browser sent the request body; it does not yet mean the movie is available.

If storage rejects a file, the new progress panel shows the safe cause and which configuration to check. In Render's Environment section, verify these four values against the Cloudflare R2 dashboard: `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Use an R2 S3 API credential with Object Read & Write access to the selected private bucket, not a general Cloudflare API token. The backend uses R2-compatible signing and only required S3 checksums. Never share access keys or secret values in a screenshot or chat.

If the upload is not confirmed, check the collection and Render service logs before retrying; look for the upload ID or the sanitized R2 error code. The task and its progress are local to the single Render instance, so a restart can interrupt processing. The request body must still fit hosting limits and temporary disk space; very large videos may require a future direct multipart upload architecture. Deploy the backend first, then Vercel.

## Room-code entry update
Deploy Render first (migration 0004_code_entry rotates any previously password-protected open room codes), then Vercel. The host sees the code at the top of the room and on their room cards. The new join endpoint requires an authenticated verified account and only the code; recipient-specific invitations and room passwords are no longer used. A code is a shared access credential, not proof of individual invitation. Share it privately. Room membership, host-only actions, rate limits, 8-member capacity and room expiration still apply. A host removal prevents the removed account from rejoining that room. Refreshing a room in the same browser tab restores its membership and connection.

## Share links and theater experience
Deploy the backend first to apply migration 0005_room_experience, then Vercel. The migration adds per-account recent theater activity and distinguishes persisted system messages from chat, with existing chat preserved. Only the authorized room host can request the direct link (/room/CODE). Invite links are equivalent to codes; do not post them publicly. Anyone with the link and a verified account may join until the room expires or closes, unless the account was removed. Viewers cannot mint links through the API, create rooms, upload, transfer hosting, or access unassigned media. Do not add public sample movies to the private collection.

In Supabase Auth → URL Configuration, keep the exact frontend Site URL and allow its /room/** redirect path so an email confirmation can return the user to the shared room. The frontend preserves code entry through sign-in and restores active membership on refresh. No external public media URLs or sample films were imported. Recently opened history describes authorized theater access, not a claim the entire film was watched. The live synchronization chip shows measured playhead drift and round-trip latency.

## Cinema feature update
Deploy Render first; migration 0006_cinema_features preserves existing movies/rooms and adds optional metadata, private external source fields, and UTC scheduled timestamps. The only administrator is the Supabase-verified cheenu.exe@gmail.com identity. Legacy ADMIN_EMAILS variables do not control access. Deploy Vercel after the backend; npm prebuild copies the pinned package's WebAssembly decoder to public/wasm. No sample video or third-party binary is committed.

For Nextcloud or direct HTTPS video links, add only trusted, exact public hostnames to EXTERNAL_MEDIA_HOSTS (comma-separated; no schemes, wildcards or private addresses). Drive/Dropbox domains are recognized automatically. A source must allow HTTPS byte-range reads with no credentials beyond the supplied authorized share link; warning pages, nonseekable hosts and private network targets are rejected. Keep the source permissions valid. External files and MKV/AVI range streaming consume Render bandwidth; private browser-native media still streams directly from R2. The secure proxy does not expose the raw source URL, and the production server disables access logging to avoid recording temporary grants.

The scheduler runs on the single Render instance. An offline/sleeping backend cannot broadcast at the exact start time; it catches up from the persisted scheduled timestamp when online. Scheduled rooms stay open if the host steps away and can be explicitly closed or cancelled. Browsers may require a user gesture for playback or audio. Test actual storage providers, source permissions, codec support, automatic start across distinct accounts and cross-device voice before public release.
