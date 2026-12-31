# Deployment

## Supabase
Create a project and enable email authentication with Confirm email enabled (required for verified admin and viewer identities). Set the frontend site URL and allowed redirects. Use the dashboard's database connection string (a compatible direct or session-pooler URL) and keep it secret. Backend authentication validates tokens against Supabase Auth. The public/publishable key alone is not an admin credential; supply the actual administrator emails separately. Database schema is applied by Alembic. Use the database owner or a trusted backend role with appropriate table access; RLS and grants block direct browser access to app tables.

## Cloudflare R2
Create a private bucket with no public access. Create a bucket-limited S3 API token with object read/write. Set backend R2 variables. Configure CORS for the exact Vercel origin, methods GET/HEAD, request headers Range, and exposed headers Accept-Ranges, Content-Range, Content-Length, Content-Type, ETag. Signed URLs use the S3 API endpoint; no public custom-domain bypass. The frontend receives time-limited GET URLs only. Do not expose storage secrets.

## Render
Create a Docker web service using root backend and backend/Dockerfile. Copy render.yaml environment settings. Keep one instance and one worker initially. Set ADMIN_EMAILS to the confirmed sign-in email of the sole administrator; the default empty value grants nobody admin access. Never use a public frontend variable for this setting. Set FRONTEND_ORIGIN exactly, without trailing slash. The container runs Alembic before Uvicorn startup. Health endpoint: /health/ready. Check startup logs and database readiness.

## Vercel
Import the repository, select frontend as the root, Next.js preset, set the three NEXT_PUBLIC variables. Set NEXT_PUBLIC_API_URL to the Render HTTPS URL. The frontend derives WSS URLs based on HTTPS. Confirm browser network calls and sign-up redirect behavior.

## Voice
STUN-only works on some networks. For restrictive NATs configure a coturn REST-auth shared secret, TURN_URL and TURN_SHARED_SECRET on the backend. Never place the secret on the frontend. The backend issues temporary room-authorized TURN credentials. Configure TLS and allowed network ports on the TURN provider.

## Acceptance checklist (run manually with actual configured services)
- Sign up, confirm email, sign in and sign out. Verify that only the configured administrator sees the movie library, upload, room creation and invite controls.
- Generate an email-bound link for each viewer. Check that another account cannot use a forwarded link, that ordinary accounts cannot create rooms or invites, and that leaving as host closes the room instead of transferring control.
- The upgrade closes previously open rooms because their memberships were created under the old code-only policy; room and chat records are retained. The administrator can create new rooms and invite viewers individually.
- Upload a rights-cleared MP4 (H.264/AAC), check stored SHA-256, file size, metadata and seek requests returning 206.
- Join with three independent browser sessions; compare playback timestamps during play, pause, seek and reconnect.
- Check expired media URL recovery and rejection of room authorization for nonmembers.
- Check chat, microphone permission, voice signaling and TURN fallback on different networks.
- Test rejection of invalid state revisions, viewer control attempts and expired room codes.

## Midnight Lounge update
Deploy the latest Render backend first (it applies migration 0003_room_modes automatically), then redeploy Vercel. The migration adds optional room names and allows movie-free rooms without changing existing room records. Test a lounge with two invited users, switch to a selected authorized movie and back to lounge, and verify that ordinary viewers cannot switch modes. Chat and voice use the existing membership-authorized connections. The new voice presence and reactions are ephemeral.
