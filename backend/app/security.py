import hashlib
import secrets
import hmac
import httpx
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from .config import settings
from .db import db, User

bearer = HTTPBearer(auto_error=False)

# This is a private, single-owner installation. The email is an identifier,
# not a credential: only Supabase-verified identities can receive this role.
OWNER_EMAIL = "cheenu.exe@gmail.com"

def verify_token(token: str) -> dict:
    cfg = settings()
    try:
        response = httpx.get(cfg.supabase_url.rstrip("/") + "/auth/v1/user",
            headers={"apikey": cfg.supabase_publishable_key, "Authorization": "Bearer " + token}, timeout=8)
    except httpx.RequestError:
        raise HTTPException(503, "Authentication service unavailable")
    if response.status_code == 429 or response.status_code >= 500:
        raise HTTPException(503, "Authentication service temporarily unavailable")
    if response.status_code != 200:
        raise HTTPException(401, "Invalid or expired session")
    try:
        identity = response.json()
    except ValueError:
        raise HTTPException(503, "Authentication service temporarily unavailable")
    if not isinstance(identity, dict):
        raise HTTPException(503, "Authentication service temporarily unavailable")
    if not identity.get("id") or not identity.get("email"):
        raise HTTPException(401, "Invalid user")
    return identity

def upsert_user(s: Session, identity: dict) -> User:
    verified = bool(identity.get("email_confirmed_at"))
    user = s.get(User, identity["id"])
    if user is None:
        metadata = identity.get("user_metadata") or {}
        user = User(id=identity["id"], email=identity["email"], email_verified=verified, username=str(metadata.get("username") or identity["email"].split("@")[0])[:80])
        s.add(user)
        s.commit()
    elif user.email != identity["email"] or user.email_verified != verified:
        user.email = identity["email"]
        user.email_verified = verified
        s.commit()
    return user

def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), s: Session = Depends(db)):
    if not credentials:
        raise HTTPException(401, "Sign in required")
    return upsert_user(s, verify_token(credentials.credentials))

def is_admin(user: User | None):
    return bool(user and user.email_verified and user.email.strip().casefold() == OWNER_EMAIL)

def require_admin(user: User = Depends(current_user)):
    if not is_admin(user):
        raise HTTPException(403, "Administrator access required")
    return user

def hash_password(password: str):
    salt = secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
    return salt + ":" + digest

def check_password(password: str, encoded: str):
    salt, digest = encoded.split(":")
    actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
    return hmac.compare_digest(actual, digest)
