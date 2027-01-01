from datetime import datetime, timezone
from uuid import uuid4
from sqlalchemy import String, Integer, BigInteger, Float, Boolean, ForeignKey, DateTime, UniqueConstraint, create_engine, false
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker
from .config import settings

def now():
    return datetime.now(timezone.utc)

def uid():
    return str(uuid4())

class Base(DeclarativeBase):
    pass

class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    username: Mapped[str] = mapped_column(String(80))
    email: Mapped[str] = mapped_column(String(320))
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    avatar_url: Mapped[str | None] = mapped_column(String(1000))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class Movie(Base):
    __tablename__ = "movies"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    title: Mapped[str] = mapped_column(String(200), index=True)
    description: Mapped[str] = mapped_column(String(2000), default="")
    poster_url: Mapped[str | None] = mapped_column(String(1000))
    object_key: Mapped[str] = mapped_column(String(500), unique=True)
    file_size: Mapped[int] = mapped_column(BigInteger)
    duration: Mapped[float] = mapped_column(Float)
    resolution: Mapped[str] = mapped_column(String(40))
    video_codec: Mapped[str] = mapped_column(String(40))
    audio_codec: Mapped[str] = mapped_column(String(40))
    bitrate: Mapped[int] = mapped_column(BigInteger)
    mime_type: Mapped[str] = mapped_column(String(100))
    sha256: Mapped[str] = mapped_column(String(64))
    source_url: Mapped[str | None] = mapped_column(String(4000))
    source_kind: Mapped[str] = mapped_column(String(20), default="private", server_default="private")
    genre: Mapped[str | None] = mapped_column(String(80))
    year: Mapped[int | None] = mapped_column(Integer)
    rating: Mapped[str | None] = mapped_column(String(30))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class Room(Base):
    __tablename__ = "rooms"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    room_code: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    host_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    movie_id: Mapped[str | None] = mapped_column(ForeignKey("movies.id"), nullable=True)
    name: Mapped[str | None] = mapped_column(String(80))
    password_hash: Mapped[str | None] = mapped_column(String(256))
    status: Mapped[str] = mapped_column(String(20), default="open")
    group_wait: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

class Participant(Base):
    __tablename__ = "participants"
    __table_args__ = (UniqueConstraint("room_id","user_id"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    room_id: Mapped[str] = mapped_column(ForeignKey("rooms.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    role: Mapped[str] = mapped_column(String(20), default="viewer")
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class RoomInvite(Base):
    __tablename__ = "room_invites"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    room_id: Mapped[str] = mapped_column(ForeignKey("rooms.id", ondelete="CASCADE"), index=True)
    email: Mapped[str] = mapped_column(String(320))
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class State(Base):
    __tablename__ = "playback_states"
    room_id: Mapped[str] = mapped_column(ForeignKey("rooms.id", ondelete="CASCADE"), primary_key=True)
    movie_id: Mapped[str] = mapped_column(ForeignKey("movies.id"))
    playback_position: Mapped[float] = mapped_column(Float, default=0)
    playback_status: Mapped[str] = mapped_column(String(20), default="paused")
    playback_rate: Mapped[float] = mapped_column(Float, default=1)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    server_timestamp: Mapped[float] = mapped_column(Float)

class Message(Base):
    __tablename__ = "messages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    room_id: Mapped[str] = mapped_column(ForeignKey("rooms.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    message: Mapped[str] = mapped_column(String(1500))
    kind: Mapped[str] = mapped_column(String(12), default="chat", server_default="chat")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

class WatchHistory(Base):
    __tablename__ = "watch_history"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id",ondelete="CASCADE"), primary_key=True)
    movie_id: Mapped[str] = mapped_column(ForeignKey("movies.id",ondelete="CASCADE"), primary_key=True)
    room_id: Mapped[str | None] = mapped_column(ForeignKey("rooms.id",ondelete="SET NULL"))
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)

def make_url():
    url = settings().database_url
    return url.replace("postgres://","postgresql+psycopg://",1).replace("postgresql://","postgresql+psycopg://",1)

engine = create_engine(make_url(), pool_pre_ping=True, pool_size=5, max_overflow=5)
Session = sessionmaker(bind=engine, expire_on_commit=False)

def db():
    with Session() as session:
        yield session
