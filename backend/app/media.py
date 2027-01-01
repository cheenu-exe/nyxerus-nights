import hashlib
import json
import logging
import math
import os
import shutil
import subprocess
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError, BotoCoreError, EndpointConnectionError, ConnectTimeoutError, ReadTimeoutError
from boto3.exceptions import S3UploadFailedError
from fastapi import HTTPException, UploadFile
from .config import settings
from .db import Movie

log = logging.getLogger(__name__)
TYPES = {".mp4": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mov": "video/quicktime", ".avi": "video/x-msvideo"}


def client():
    cfg = settings()
    required = ("r2_account_id", "r2_bucket", "r2_access_key_id", "r2_secret_access_key")
    missing = [name.upper() for name in required if not getattr(cfg, name).strip()]
    if missing:
        raise HTTPException(503, "Private storage is not configured. Missing server settings: " + ", ".join(missing))
    # R2 does not implement every optional AWS S3 checksum combination.
    # Enable checksums required by the operation, not optional AWS-specific defaults.
    return boto3.client("s3", endpoint_url=f"https://{cfg.r2_account_id.strip()}.r2.cloudflarestorage.com",
        aws_access_key_id=cfg.r2_access_key_id.strip(), aws_secret_access_key=cfg.r2_secret_access_key.strip(),
        region_name="auto", config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
            request_checksum_calculation="when_required", response_checksum_validation="when_required",
            connect_timeout=10, read_timeout=60, retries={"mode": "standard", "total_max_attempts": 3}))


def public_movie(m):
    return {key: getattr(m, key) for key in ("id", "title", "description", "poster_url", "file_size", "duration", "resolution", "video_codec", "audio_codec", "bitrate", "mime_type", "sha256", "source_kind", "genre", "year", "rating")}


@dataclass
class StagedUpload:
    folder: str
    path: str
    suffix: str
    size: int
    sha256: str

    def cleanup(self):
        shutil.rmtree(self.folder, ignore_errors=True)


def stage_file(file: UploadFile) -> StagedUpload:
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in TYPES:
        raise HTTPException(400, "Unsupported file extension")
    cfg = settings()
    folder = tempfile.mkdtemp(prefix="nyxerus-upload-")
    path = os.path.join(folder, "source" + suffix)
    digest = hashlib.sha256()
    size = 0
    try:
        with open(path, "wb") as out:
            while chunk := file.file.read(4 * 1024 * 1024):
                size += len(chunk)
                if size > cfg.max_upload_bytes:
                    raise HTTPException(413, "File exceeds upload limit")
                digest.update(chunk)
                out.write(chunk)
        if size == 0:
            raise HTTPException(400, "The selected video is empty")
        return StagedUpload(folder, path, suffix, size, digest.hexdigest())
    except OSError as exc:
        shutil.rmtree(folder, ignore_errors=True)
        log.error("Temporary upload storage failed: %s", type(exc).__name__)
        raise HTTPException(507, "The server could not store the incoming file. Check available Render disk space.") from exc
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        raise


def _number(value, default=0.0):
    try:
        n = float(value)
        return n if math.isfinite(n) else default
    except (ValueError, TypeError, OverflowError):
        return default


def storage_error(exc):
    """Convert SDK errors into safe, actionable messages without exposing credentials."""
    current = exc
    seen = set()
    code = ""
    network = False
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if isinstance(current, ClientError):
            code = str(current.response.get("Error", {}).get("Code", ""))
        if isinstance(current, (EndpointConnectionError, ConnectTimeoutError, ReadTimeoutError)):
            network = True
        current = current.__cause__ or current.__context__
    log.warning("R2 upload failed: type=%s, code=%s", type(exc).__name__, code if code.isalnum() else "unknown")
    if code in {"AccessDenied", "Forbidden", "InvalidAccessKeyId", "SignatureDoesNotMatch", "InvalidToken", "ExpiredToken", "403", "401"}:
        return HTTPException(502, "Private storage rejected the upload. Check the R2 access key, secret, account ID, and Object Read & Write permissions for this bucket.")
    if code in {"NoSuchBucket", "NotFound", "404"}:
        return HTTPException(502, "The private storage bucket was not found. Check R2_BUCKET and R2_ACCOUNT_ID on Render.")
    if network:
        return HTTPException(503, "The server could not reach Cloudflare R2. Check the R2 account ID and try again.")
    if code in {"InvalidRequest", "InvalidArgument", "NotImplemented", "BadDigest"}:
        return HTTPException(502, "Cloudflare R2 rejected the storage request. Check the R2 configuration and server logs.")
    return HTTPException(502, "Private storage could not save the file. Check the R2 configuration and Render logs.")


def save_staged(staged: StagedUpload, title: str, description: str, on_saving=None, on_bytes=None):
    try:
        probe = subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", staged.path],
                               capture_output=True, check=True, timeout=90)
        metadata = json.loads(probe.stdout)
        video = next(v for v in metadata["streams"] if v["codec_type"] == "video")
        audio = next((v for v in metadata["streams"] if v["codec_type"] == "audio"), {})
        fmt = metadata.get("format", {})
        duration = _number(fmt.get("duration"), _number(video.get("duration")))
        width, height = int(video["width"]), int(video["height"])
        if not 0 < duration < 86400 or width <= 0 or height <= 0:
            raise ValueError("Invalid metadata")
        # ffprobe can report N/A for a valid file. Compute a fallback bitrate.
        bitrate = int(_number(fmt.get("bit_rate"), staged.size * 8 / duration))
        video_codec = video.get("codec_name") or "unknown"
        audio_codec = audio.get("codec_name") or "none"
    except (subprocess.SubprocessError, ValueError, TypeError, KeyError, StopIteration, OSError, OverflowError) as exc:
        log.warning("Video inspection failed: %s", type(exc).__name__)
        raise HTTPException(422, "Unable to inspect this video. Use a valid, playable video file (MP4 H.264/AAC is recommended).") from exc

    cfg = settings()
    key = f"movies/{uuid.uuid4().hex}{staged.suffix}"
    if on_saving:
        on_saving(staged.size)
    try:
        storage = client()
        storage.upload_file(staged.path, cfg.r2_bucket.strip(), key,
            ExtraArgs={"ContentType": TYPES[staged.suffix], "Metadata": {"sha256": staged.sha256}}, Callback=on_bytes)
    except (ClientError, BotoCoreError, S3UploadFailedError) as exc:
        raise storage_error(exc) from exc
    return Movie(title=title, description=description, object_key=key, file_size=staged.size, duration=duration,
        resolution=f"{width}x{height}", video_codec=video_codec, audio_codec=audio_codec,
        bitrate=bitrate, mime_type=TYPES[staged.suffix], sha256=staged.sha256)


def upload(file: UploadFile, title: str, description: str, on_saving=None, on_bytes=None):
    staged = stage_file(file)
    try:
        return save_staged(staged, title, description, on_saving, on_bytes)
    finally:
        staged.cleanup()


def signed_url(movie):
    cfg = settings()
    return client().generate_presigned_url("get_object", Params={"Bucket": cfg.r2_bucket.strip(), "Key": movie.object_key}, ExpiresIn=cfg.signed_url_seconds)
