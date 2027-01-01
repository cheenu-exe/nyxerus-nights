from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    database_url: str
    supabase_url: str
    supabase_publishable_key: str
    admin_emails: str = ""
    frontend_origin: str = "http://localhost:3000"
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = ""
    external_media_hosts: str = ""
    turn_url: str = ""
    turn_shared_secret: str = ""
    signed_url_seconds: int = 900
    max_upload_bytes: int = 15 * 1024**3
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

@lru_cache
def settings() -> Settings:
    return Settings()
