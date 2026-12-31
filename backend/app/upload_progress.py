"""Ephemeral progress for the single-worker upload pipeline."""
from threading import Lock
from time import monotonic

_lock = Lock()
_uploads = {}
_TTL = 1800

def _prune():
    cutoff = monotonic() - _TTL
    for key, record in list(_uploads.items()):
        if record["updated_at"] < cutoff and record["stage"] in {"complete", "failed"}:
            del _uploads[key]

def start(owner, upload_id):
    with _lock:
        _prune()
        key = (owner, upload_id)
        if key in _uploads:
            return False
        _uploads[key] = {"stage": "checking", "loaded": 0, "total": 0, "updated_at": monotonic()}
        return True

def stage(owner, upload_id, name, total=None, *, error=None, movie=None):
    with _lock:
        record = _uploads.get((owner, upload_id))
        if record is not None:
            record["stage"] = name
            record["updated_at"] = monotonic()
            if error is not None:
                record["error"] = error
            if movie is not None:
                record["movie"] = movie
            if total is not None:
                record["total"] = total
                record["loaded"] = 0

def advance(owner, upload_id, amount):
    # boto3 invokes its transfer callback from worker threads, including retry corrections.
    with _lock:
        record = _uploads.get((owner, upload_id))
        if record is not None and record["stage"] == "saving":
            record["loaded"] = min(record["total"], max(0, record["loaded"] + amount))
            record["updated_at"] = monotonic()

def read(owner, upload_id):
    with _lock:
        _prune()
        record = _uploads.get((owner, upload_id))
        if record is None:
            return None
        return {name: record[name] for name in ("stage", "loaded", "total", "error", "movie") if name in record}
