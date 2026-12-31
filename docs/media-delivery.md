# Media delivery
The backend validates the original upload with FFprobe, calculates SHA-256 and uploads the unchanged bytes to R2. Boto3 transfers large objects using multipart upload. Movie metadata is persisted and no FFmpeg transcode is performed.

Browser playback uses a short-lived signed R2 GET URL. Configure byte-range support and CORS and confirm partial response behavior with a real object. Reauthorization periodically refreshes the source and playback state corrects the playhead.

Prefer source MP4 H.264/AAC for broad browser compatibility; WebM, MOV and MKV support varies. Unsupported formats display a browser playback error. No adaptive bitrate conversion is performed in this implementation. Do not upload content without authorization.


## Upload progress
The admin upload dialog reports real HTTP request bytes sent to the backend and then shows a separate private-storage transfer percentage using the S3 upload callback. Video inspection and database finalization are shown as status messages rather than estimated percentages. Completion requires the background upload status to report successful storage and database finalization. Progress records are per administrator and upload ID, retained briefly in memory on the single backend worker; they do not survive a server restart.
