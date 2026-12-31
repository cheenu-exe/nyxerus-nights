# Media delivery
The backend validates the original upload with FFprobe, calculates SHA-256 and uploads the unchanged bytes to R2. Boto3 transfers large objects using multipart upload. Movie metadata is persisted and no FFmpeg transcode is performed.

Browser playback uses a short-lived signed R2 GET URL. Configure byte-range support and CORS and confirm partial response behavior with a real object. Reauthorization periodically refreshes the source and playback state corrects the playhead.

Prefer source MP4 H.264/AAC for broad browser compatibility; WebM, MOV and MKV support varies. Unsupported formats display a browser playback error. No adaptive bitrate conversion is performed in this implementation. Do not upload content without authorization.
