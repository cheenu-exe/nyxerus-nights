"""Ephemeral, narrowly scoped stream grants. The room and membership are rechecked per request."""
import hashlib
import secrets
import threading
import time

_lock=threading.Lock()
_grants={}
def _key(token):
    return hashlib.sha256(token.encode()).digest()
def issue(user_id,room_id,movie_id,ttl):
    token=secrets.token_urlsafe(32)
    with _lock:
        at=time.monotonic()
        for k, item in list(_grants.items()):
            if item[3]<=at: _grants.pop(k,None)
        if len(_grants)>=10000:
            _grants.pop(next(iter(_grants)))
        _grants[_key(token)]=(user_id,room_id,movie_id,at+ttl)
    return token

def resolve(token):
    if not isinstance(token,str) or len(token)!=43: return None
    with _lock:
        k=_key(token)
        value=_grants.get(k)
        if not value: return None
        if value[3]<=time.monotonic():
            _grants.pop(k,None);return None
        return value[:3]
