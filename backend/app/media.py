import hashlib
import json
import os
import subprocess
import tempfile
import uuid
from pathlib import Path
import boto3
from botocore.config import Config
from fastapi import HTTPException, UploadFile
from .config import settings
from .db import Movie

def client():
    cfg = settings()
    if not all((cfg.r2_account_id,cfg.r2_bucket,cfg.r2_access_key_id,cfg.r2_secret_access_key)):
        raise HTTPException(503, "Private media storage is not configured")
    return boto3.client("s3", endpoint_url=f"https://{cfg.r2_account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=cfg.r2_access_key_id, aws_secret_access_key=cfg.r2_secret_access_key,
        region_name="auto", config=Config(signature_version="s3v4"))

def public_movie(m):
    return {key: getattr(m,key) for key in ("id","title","description","poster_url","file_size","duration","resolution","video_codec","audio_codec","bitrate","mime_type","sha256")}

def upload(file: UploadFile, title: str, description: str, on_saving=None, on_bytes=None):
    cfg = settings()
    suffix = Path(file.filename or "").suffix.lower()
    types = {".mp4":"video/mp4",".webm":"video/webm",".mkv":"video/x-matroska",".mov":"video/quicktime"}
    if suffix not in types:
        raise HTTPException(400,"Unsupported file extension")
    key = f"movies/{uuid.uuid4().hex}{suffix}"
    digest=hashlib.sha256()
    size=0
    with tempfile.TemporaryDirectory() as folder:
        path=os.path.join(folder,"source"+suffix)
        with open(path,"wb") as out:
            while chunk:=file.file.read(4*1024*1024):
                size+=len(chunk)
                if size>cfg.max_upload_bytes:
                    raise HTTPException(413,"File exceeds upload limit")
                digest.update(chunk)
                out.write(chunk)
        try:
            probe=subprocess.run(["ffprobe","-v","error","-show_streams","-show_format","-of","json",path],capture_output=True,check=True,timeout=90)
            metadata=json.loads(probe.stdout)
            video=next(v for v in metadata["streams"] if v["codec_type"]=="video")
            audio=next((v for v in metadata["streams"] if v["codec_type"]=="audio"),{})
            duration=float(metadata["format"]["duration"])
            if not 0<duration<86400:
                raise ValueError("Invalid duration")
        except (subprocess.SubprocessError,ValueError,KeyError,StopIteration,OSError):
            raise HTTPException(422,"Unable to inspect video")
        storage=client()
        if on_saving:
            on_saving(size)
        storage.upload_file(path,cfg.r2_bucket,key,ExtraArgs={"ContentType":types[suffix],"Metadata":{"sha256":digest.hexdigest()}},Callback=on_bytes)
        return Movie(title=title,description=description,object_key=key,file_size=size,duration=duration,
            resolution=f"{video['width']}x{video['height']}",video_codec=video["codec_name"],audio_codec=audio.get("codec_name","none"),
            bitrate=int(metadata["format"].get("bit_rate",0)),mime_type=types[suffix],sha256=digest.hexdigest())

def signed_url(movie):
    cfg=settings()
    return client().generate_presigned_url("get_object",Params={"Bucket":cfg.r2_bucket,"Key":movie.object_key},ExpiresIn=cfg.signed_url_seconds)
