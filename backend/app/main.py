import asyncio
import base64
import hashlib
import hmac
import logging
import secrets
import time
import threading
from collections import defaultdict
from datetime import timedelta
from uuid import UUID
from fastapi import FastAPI, BackgroundTasks, Depends, HTTPException, UploadFile, File, Form, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session as DBSession
from .config import settings
from .db import db, Session, User, Movie, Room, Participant, State, Message, WatchHistory, now
from .security import current_user, require_admin, verify_token, upsert_user, is_admin
from .media import stage_file, save_staged, StagedUpload, public_movie, signed_url, client
from .sync import transition, snapshot
from . import upload_progress

log = logging.getLogger(__name__)

app = FastAPI(title="Nyxerus Nights")
app.add_middleware(CORSMiddleware,allow_origins=[settings().frontend_origin],allow_methods=["GET","POST","DELETE","PATCH"],allow_headers=["Authorization","Content-Type"])
connections = defaultdict(dict)
locks = defaultdict(asyncio.Lock)
buffering = defaultdict(set)
voice_members = defaultdict(set)
group_paused = set()
join_attempts = {}
rate_lock = threading.Lock()

def limit(key, count, window):
    at=time.monotonic()
    with rate_lock:
        for k, times in list(join_attempts.items()):
            if not times or at-times[-1]>300: join_attempts.pop(k,None)
        times=[t for t in join_attempts.get(key,[]) if at-t<window]
        if len(times)>=count: raise HTTPException(429,'Too many requests. Try again shortly.')
        join_attempts[key]=times+[at]


class ProfileUpdate(BaseModel):
    username: str=Field(min_length=1,max_length=80)

class CreateRoom(BaseModel):
    movie_id: str | None = None
    name: str = Field(default="", max_length=80)

class Authorize(BaseModel):
    room_code: str

def get_room(s, code, *, lock=False):
    normalized = "".join(code.split()).replace("-", "").upper()
    query = select(Room).where(Room.room_code==normalized, Room.status=="open", Room.expires_at>now())
    if lock:
        query = query.with_for_update()
    room = s.scalar(query)
    if not room or not is_admin(s.get(User, room.host_id)):
        raise HTTPException(404, "Room not found or expired. Check the code with your host.")
    return room

def member(s, room, user_id):
    user = s.get(User, user_id)
    if not user or not user.email_verified:
        raise HTTPException(403, "Verify your email before joining a room.")
    p = s.scalar(select(Participant).where(Participant.room_id==room.id, Participant.user_id==user_id))
    if p is not None and p.role == "removed":
        raise HTTPException(403, "The host removed you from this room.")
    if p is None:
        raise HTTPException(403, "Enter the room code to join first.")
    return p

def message_payload(s,m):
    return {"id":m.id,"user_id":m.user_id,"username":s.get(User,m.user_id).username,"text":m.message,"kind":m.kind,"created_at":m.created_at.isoformat()}

def room_payload(s,room):
    members=s.scalars(select(Participant).where(Participant.room_id==room.id,Participant.role!="removed")).all()
    history=s.scalars(select(Message).where(Message.room_id==room.id).order_by(Message.created_at.desc()).limit(100)).all()
    movie=s.get(Movie,room.movie_id) if room.movie_id else None
    state=s.get(State,room.id) if movie else None
    return {"code":room.room_code,"host_id":room.host_id,"name":room.name or (movie.title if movie else "Lounge"),
        "mode":"theater" if movie else "lounge","movie":public_movie(movie) if movie else None,
        "group_wait":room.group_wait,"state":snapshot(state) if state else None,
        "participants":[{"id":p.user_id,"username":s.get(User,p.user_id).username,"online":p.user_id in connections[room.id],"buffering":p.user_id in buffering[room.id],"voice":p.user_id in voice_members[room.id]} for p in members],
        "messages":[message_payload(s,m) for m in reversed(history)]}

@app.get("/health")
def health():
    return {"status":"ok"}

@app.get("/health/ready")
def ready(s:DBSession=Depends(db)):
    s.execute(text("SELECT 1"))
    return {"database":"ready"}

@app.get("/api/auth/me")
def me(user:User=Depends(current_user)):
    return {"id":user.id,"username":user.username,"email":user.email,"admin":is_admin(user)}

@app.patch("/api/auth/profile")
def profile(body:ProfileUpdate,user:User=Depends(current_user),s:DBSession=Depends(db)):
    if not body.username.strip(): raise HTTPException(422,"Username cannot be empty")
    user.username=body.username.strip();s.commit()
    return {"id":user.id,"username":user.username,"email":user.email,"admin":is_admin(user)}

@app.get("/api/admin/storage")
def storage_usage(user:User=Depends(require_admin),s:DBSession=Depends(db)):
    movies=s.scalars(select(Movie)).all()
    return {"movie_count":len(movies),"total_bytes":sum(m.file_size for m in movies)}

@app.get("/api/rooms")
def my_rooms(user:User=Depends(current_user),s:DBSession=Depends(db)):
    if not user.email_verified: return []
    rooms=s.scalars(select(Room).join(Participant,Participant.room_id==Room.id).where(
        Participant.user_id==user.id,Participant.role!="removed",Room.status=="open",Room.expires_at>now()).order_by(Room.created_at.desc())).all()
    result=[]
    for r in rooms:
        if not is_admin(s.get(User,r.host_id)): continue
        movie=s.get(Movie,r.movie_id) if r.movie_id else None
        result.append({"code":r.room_code,"title":r.name or (movie.title if movie else "Lounge"),
            "mode":"theater" if movie else "lounge","movie_title":movie.title if movie else None,
            "poster_url":movie.poster_url if movie else None,"online_count":len(connections[r.id]),
            "host":r.host_id==user.id and is_admin(user),"created_at":r.created_at.isoformat()})
    return result

@app.get("/api/rooms/{code}/voice-config")
def voice_config(code:str,user:User=Depends(current_user),s:DBSession=Depends(db)):
    room=get_room(s,code);member(s,room,user.id)
    cfg=settings()
    servers=[{"urls":"stun:stun.l.google.com:19302"}]
    if cfg.turn_url and cfg.turn_shared_secret:
        name=f"{int(time.time())+3600}:{user.id}"
        credential=base64.b64encode(hmac.new(cfg.turn_shared_secret.encode(),name.encode(),hashlib.sha1).digest()).decode()
        servers.append({"urls":cfg.turn_url,"username":name,"credential":credential})
    return {"iceServers":servers}

@app.get("/api/movies")
def movies(user:User=Depends(require_admin),s:DBSession=Depends(db)):
    return [public_movie(m) for m in s.scalars(select(Movie).order_by(Movie.created_at.desc()))]

@app.get("/api/movies/{movie_id}")
def movie(movie_id:str,user:User=Depends(require_admin),s:DBSession=Depends(db)):
    m=s.get(Movie,movie_id)
    if not m: raise HTTPException(404,"Movie not found")
    return public_movie(m)

@app.get("/api/movies/uploads/{upload_id}")
def movie_upload_progress(upload_id:UUID,user:User=Depends(require_admin)):
    progress=upload_progress.read(user.id,str(upload_id))
    if progress is None:
        raise HTTPException(404,"Upload not started or no longer available")
    return progress

def process_upload(staged: StagedUpload, title: str, description: str, owner: str, key: str | None):
    """Own the staged file and database session independently of the HTTP request."""
    def update(name, total=None, **kwargs):
        if key:
            upload_progress.stage(owner, key, name, total, **kwargs)
    def bytes_sent(amount):
        if key:
            upload_progress.advance(owner, key, amount)
    try:
        m = save_staged(staged, title, description, on_saving=lambda size: update("saving", size), on_bytes=bytes_sent)
        update("finalizing")
        with Session() as s:
            s.add(m)
            try:
                s.commit()
            except Exception as exc:
                s.rollback()
                log.error("Upload %s database save failed: %s", key, type(exc).__name__)
                try:
                    client().delete_object(Bucket=settings().r2_bucket.strip(), Key=m.object_key)
                except Exception as cleanup:
                    log.warning("Upload %s R2 cleanup failed: %s", key, type(cleanup).__name__)
                raise HTTPException(503, "The video was transferred to storage, but its movie record could not be saved. Check the database connection.") from exc
            result = public_movie(m)
        update("complete", movie=result)
        return result
    except HTTPException as exc:
        update("failed", error=exc.detail)
        raise
    except Exception as exc:
        log.error("Upload %s processing failed: %s", key, type(exc).__name__)
        detail = "The server could not finish processing this upload. Check the Render logs."
        update("failed", error=detail)
        raise HTTPException(500, detail) from exc
    finally:
        staged.cleanup()


def background_upload(staged: StagedUpload, title: str, description: str, owner: str, key: str):
    try:
        process_upload(staged, title, description, owner, key)
    except HTTPException:
        # The response has already been sent; progress carries the safe error detail.
        pass


@app.post("/api/movies/upload", status_code=201)
def upload_movie(tasks: BackgroundTasks, file: UploadFile = File(...), title: str = Form(..., min_length=1, max_length=200),
                 description: str = Form("", max_length=2000), rights_confirmed: bool = Form(False),
                 upload_id: UUID | None = Form(None), background: bool = Form(False), user: User = Depends(require_admin)):
    if not rights_confirmed:
        raise HTTPException(400, "Confirm authorization to share this media")
    key = str(upload_id) if upload_id else None
    if background and not key:
        raise HTTPException(400, "Upload ID is required for background processing")
    owner = user.id
    if key and not upload_progress.start(owner, key):
        raise HTTPException(409, "Upload ID already in use")
    try:
        staged = stage_file(file)
    except HTTPException as exc:
        if key:
            upload_progress.stage(owner, key, "failed", error=exc.detail)
        raise
    except Exception as exc:
        log.error("Upload %s staging failed: %s", key, type(exc).__name__)
        detail = "The server could not receive the video. Check the Render logs."
        if key:
            upload_progress.stage(owner, key, "failed", error=detail)
        raise HTTPException(500, detail) from exc
    if background:
        # Copy the request's temporary file before acknowledging; FastAPI may close it
        # as soon as the request finishes. The task owns the independent local copy.
        tasks.add_task(background_upload, staged, title, description, owner, key)
        return JSONResponse(status_code=202, content={"accepted": True, "upload_id": key})
    return process_upload(staged, title, description, owner, key)

@app.delete("/api/movies/{movie_id}")
def delete_movie(movie_id:str,user:User=Depends(require_admin),s:DBSession=Depends(db)):
    m=s.get(Movie,movie_id)
    if not m: raise HTTPException(404,"Movie not found")
    if s.scalar(select(Room).where(Room.movie_id==movie_id).limit(1)):
        raise HTTPException(409,"Movie is referenced by a room")
    client().delete_object(Bucket=settings().r2_bucket,Key=m.object_key)
    s.delete(m);s.commit()
    return {"deleted":True}

@app.post("/api/rooms",status_code=201)
def create_room(body:CreateRoom,user:User=Depends(require_admin),s:DBSession=Depends(db)):
    limit(("create",user.id),10,60)
    movie=s.get(Movie,body.movie_id) if body.movie_id else None
    if body.movie_id and movie is None: raise HTTPException(404,"Movie not found")
    name=body.name.strip() or None
    room=Room(room_code=secrets.token_hex(6).upper(),host_id=user.id,movie_id=body.movie_id,name=name,
              password_hash=None,expires_at=now()+timedelta(hours=24))
    s.add(room);s.flush()
    s.add(Participant(room_id=room.id,user_id=user.id,role="host"))
    s.add(Message(room_id=room.id,user_id=user.id,message=user.username+" started the room.",kind="system"))
    if movie: s.add(State(room_id=room.id,movie_id=movie.id,server_timestamp=time.time()))
    s.commit()
    return room_payload(s,room)

@app.get("/api/rooms/{code}")
def get_room_info(code:str,user:User=Depends(current_user),s:DBSession=Depends(db)):
    room=get_room(s,code);member(s,room,user.id)
    return room_payload(s,room)

@app.post("/api/rooms/{code}/join")
def join(code: str, user: User=Depends(current_user), s: DBSession=Depends(db)):
    if not user.email_verified:
        raise HTTPException(403, "Verify your email before joining a room.")
    limit(("join", user.id), 15, 60)
    # The Postgres row lock serializes joins, so two clients cannot exceed the room limit.
    room = get_room(s, code, lock=True)
    existing = s.scalar(select(Participant).where(Participant.room_id==room.id, Participant.user_id==user.id))
    if existing is not None:
        if existing.role == "removed":
            raise HTTPException(403, "The host removed you from this room.")
    else:
        if len(s.scalars(select(Participant).where(Participant.room_id==room.id, Participant.role!="removed")).all()) >= 8:
            raise HTTPException(409, "Room is full (maximum 8 members).")
        s.add(Participant(room_id=room.id, user_id=user.id, role="viewer"))
        s.add(Message(room_id=room.id,user_id=user.id,message=user.username+" joined the room.",kind="system"))
        s.commit()
    return room_payload(s, room)


@app.post("/api/rooms/{code}/share")
def share_room(code:str,user:User=Depends(require_admin),s:DBSession=Depends(db)):
    room=get_room(s,code);member(s,room,user.id)
    if room.host_id!=user.id:
        raise HTTPException(403,"Only the host can generate a room link.")
    limit(("share",user.id),30,60)
    # No recipient-bound token or password: the link is a convenient form of
    # the same high-entropy room code, and still requires verified sign-in.
    return {"code":room.room_code,"url":settings().frontend_origin.rstrip("/")+"/room/"+room.room_code}


def remember_movie(s,user_id,movie_id,room_id):
    # Idempotent per account and movie. A history failure must not interrupt a
    # movie that has already been authorized.
    try:
        if s.bind.dialect.name=="postgresql":
            from sqlalchemy.dialects.postgresql import insert
        else:
            from sqlalchemy.dialects.sqlite import insert
        values={"user_id":user_id,"movie_id":movie_id,"room_id":room_id,"opened_at":now()}
        stmt=insert(WatchHistory).values(**values)
        s.execute(stmt.on_conflict_do_update(index_elements=["user_id","movie_id"],
            set_={"room_id":room_id,"opened_at":values["opened_at"]}))
        s.commit()
    except Exception as exc:
        s.rollback()
        log.warning("Could not record recent movie: %s",type(exc).__name__)


@app.get("/api/history")
def recent_history(user:User=Depends(current_user),s:DBSession=Depends(db)):
    if not user.email_verified:
        return []
    rows=s.execute(select(WatchHistory,Movie).join(Movie,Movie.id==WatchHistory.movie_id)
        .where(WatchHistory.user_id==user.id).order_by(WatchHistory.opened_at.desc()).limit(8)).all()
    result=[]
    for item,movie in rows:
        active_code=None
        # A historical item is not a playback authorization. Only offer rejoin
        # while the viewer has an active membership in the same theater.
        if item.room_id:
            room=s.scalar(select(Room).where(Room.id==item.room_id,Room.status=="open",Room.expires_at>now(),Room.movie_id==movie.id))
            if room and is_admin(s.get(User,room.host_id)):
                p=s.scalar(select(Participant).where(Participant.room_id==room.id,Participant.user_id==user.id,Participant.role!="removed"))
                if p: active_code=room.room_code
        result.append({"movie":{"id":movie.id,"title":movie.title,"duration":movie.duration,"resolution":movie.resolution,"poster_url":movie.poster_url},
            "opened_at":item.opened_at.isoformat(),"room_code":active_code})
    return result


@app.post("/api/media/{movie_id}/authorize")
def authorize(movie_id:str,body:Authorize,user:User=Depends(current_user),s:DBSession=Depends(db)):
    room=get_room(s,body.room_code);member(s,room,user.id)
    if not room.movie_id or room.movie_id!=movie_id: raise HTTPException(403,"Movie not assigned to room")
    try:
        url=signed_url(s.get(Movie,movie_id))
    except HTTPException: raise
    except Exception as exc:
        log.warning("Media authorization failed: %s",type(exc).__name__)
        raise HTTPException(503,"Private media is unavailable. Check the storage configuration.") from exc
    remember_movie(s,user.id,movie_id,room.id)
    return {"url":url,"expires_in":settings().signed_url_seconds}

@app.get("/api/media/{movie_id}/metadata")
def metadata(movie_id:str,user:User=Depends(require_admin),s:DBSession=Depends(db)):
    return movie(movie_id,user,s)

async def broadcast(room_id,event):
    for ws in list(connections[room_id].values()):
        try: await ws.send_json(event)
        except Exception: pass

async def push_room(s,room):
    await broadcast(room.id,{"type":"ROOM","room":room_payload(s,room)})

async def close_room_sessions(s, room):
    room.status="closed";s.commit()
    peers=list(connections[room.id].values())
    await broadcast(room.id,{"type":"CLOSED"})
    connections.pop(room.id,None);buffering.pop(room.id,None);voice_members.pop(room.id,None);group_paused.discard(room.id)
    for peer in peers:
        try: await peer.close(code=1000)
        except Exception: pass

@app.post("/api/rooms/{code}/close")
async def close_room(code:str,user:User=Depends(require_admin),s:DBSession=Depends(db)):
    room=get_room(s,code)
    if room.host_id!=user.id:
        raise HTTPException(403,"Room host required")
    async with locks[room.id]:
        # Re-check after waiting for another room operation.
        s.refresh(room)
        if room.status=="open":
            await close_room_sessions(s,room)
    return {"closed":True}

@app.websocket("/ws/rooms/{code}")
async def room_socket(ws:WebSocket,code:str):
    if ws.headers.get("origin")!=settings().frontend_origin:
        await ws.close(code=1008);return
    await ws.accept()
    room_id=None;user_id=None;chat_last=0.0;reaction_last=0.0
    try:
        hello=await asyncio.wait_for(ws.receive_json(),timeout=10)
        if not isinstance(hello,dict) or not isinstance(hello.get("token"),str):
            raise HTTPException(401,"Sign in required")
        identity=await asyncio.to_thread(verify_token,hello["token"])
        with Session() as s:
            user=upsert_user(s,identity);room=get_room(s,code);member(s,room,user.id)
            room_id=room.id;user_id=user.id
            async with locks[room_id]:
                s.refresh(room)
                if room.status!="open" or not s.scalar(select(Room.id).where(Room.id==room.id,Room.expires_at>now())):
                    raise HTTPException(404,"Room not found or expired.")
                member(s,room,user_id)
                # Register first, then replace the older connection. Its cleanup must
                # not remove this new socket or cause two tabs to reconnect forever.
                old=connections[room_id].get(user_id)
                connections[room_id][user_id]=ws
                if old and old is not ws:
                    buffering[room_id].discard(user_id);voice_members[room_id].discard(user_id)
                    try: await old.close(code=4001,reason="Another tab connected")
                    except Exception: pass
                p=member(s,room,user_id);p.last_seen_at=now();s.commit()
                await push_room(s,room)
        while True:
            event=await asyncio.wait_for(ws.receive_json(),timeout=90)
            if not isinstance(event,dict):
                continue
            kind=event.get("type")
            at=time.time()
            async with locks[room_id]:
                if connections[room_id].get(user_id) is not ws:
                    break
                with Session() as s:
                    room=get_room(s,code);p=member(s,room,user_id)
                    host=room.host_id==user_id and is_admin(s.get(User,user_id))
                    state=s.get(State,room_id) if room.movie_id else None;movie=s.get(Movie,room.movie_id) if room.movie_id else None
                    if kind=="PING":
                        await ws.send_json({"type":"PONG","timestamp":at,"nonce":event.get("nonce"),"state":snapshot(state) if state else None})
                    elif kind in {"PLAY","PAUSE","SEEK","ENDED"}:
                        if not state or not movie: continue
                        if not host or event.get("revision")!=state.revision:
                            await ws.send_json({"type":"SYNC","state":snapshot(state)});continue
                        if kind=="PLAY" and room.group_wait and buffering[room_id]:
                            if state.playback_status=="playing":
                                transition(state,"PAUSE",at,movie.duration);s.commit()
                            group_paused.add(room_id)
                            await push_room(s,room)
                            continue
                        if kind in {"PLAY","PAUSE","ENDED"}: group_paused.discard(room_id)
                        try: transition(state,kind,at+0.2 if kind=="PLAY" else at,movie.duration,event.get("position"))
                        except ValueError:
                            await ws.send_json({"type":"ERROR","message":"Invalid playback command"});continue
                        s.commit();await broadcast(room_id,{"type":"SYNC","state":snapshot(state)})
                    elif kind in {"BUFFERING","READY"}:
                        if not state or not movie: continue
                        if (kind=="BUFFERING")== (user_id in buffering[room_id]): continue
                        if kind=="BUFFERING":buffering[room_id].add(user_id)
                        else:buffering[room_id].discard(user_id)
                        if room.group_wait and buffering[room_id] and state.playback_status=="playing":
                            transition(state,"PAUSE",at,movie.duration);group_paused.add(room_id)
                        elif room_id in group_paused and not buffering[room_id]:
                            transition(state,"PLAY",at+0.2,movie.duration);group_paused.discard(room_id)
                        s.commit();await push_room(s,room)
                    elif kind=="CHAT":
                        value=event.get("text")
                        if isinstance(value,str) and 0<len(value.strip())<=1500 and at-chat_last>=0.5:
                            chat_last=at;m=Message(room_id=room_id,user_id=user_id,message=value.strip());s.add(m);s.commit()
                            await broadcast(room_id,{"type":"CHAT","message":message_payload(s,m)})
                    elif kind=="SIGNAL":
                        receiver=connections[room_id].get(event.get("to"))
                        data=event.get("data")
                        if receiver and isinstance(data,dict) and len(str(data))<30000:
                            await receiver.send_json({"type":"SIGNAL","from":user_id,"data":data})
                    elif kind=="VOICE":
                        if isinstance(event.get("enabled"),bool) and event["enabled"]!=(user_id in voice_members[room_id]):
                            if event["enabled"]: voice_members[room_id].add(user_id)
                            else: voice_members[room_id].discard(user_id)
                            await push_room(s,room)
                    elif kind=="REACTION":
                        emoji=event.get("emoji")
                        if emoji in ("❤️","😂","🔥","👏","😮","✨") and at-reaction_last>=0.5:
                            reaction_last=at
                            await broadcast(room_id,{"type":"REACTION","emoji":emoji,"username":s.get(User,user_id).username})
                    elif kind=="SET_MOVIE":
                        if not host:
                            await ws.send_json({"type":"ERROR","message":"Only the host can change room mode."})
                            continue
                        movie_id=event.get("movie_id")
                        next_movie=s.get(Movie,movie_id) if isinstance(movie_id,str) and movie_id else None
                        if movie_id is not None and next_movie is None:
                            await ws.send_json({"type":"ERROR","message":"Movie not found."});continue
                        if movie_id==room.movie_id: continue
                        room.movie_id=next_movie.id if next_movie else None
                        buffering[room_id].clear();group_paused.discard(room_id);room.group_wait=False
                        if next_movie:
                            if state:
                                state.movie_id=next_movie.id;state.playback_position=0;state.playback_status="paused";state.playback_rate=1;state.server_timestamp=at;state.revision+=1
                            else:
                                s.add(State(room_id=room_id,movie_id=next_movie.id,server_timestamp=at))
                        elif state: s.delete(state)
                        s.commit();await push_room(s,room)
                    elif kind=="GROUP_WAIT" and host and state and movie:
                        room.group_wait=bool(event.get("enabled"))
                        if room.group_wait and buffering[room_id] and state.playback_status=="playing":
                            transition(state,"PAUSE",at,movie.duration);group_paused.add(room_id)
                        elif not room.group_wait and room_id in group_paused:
                            transition(state,"PLAY",at+0.2,movie.duration);group_paused.discard(room_id)
                        s.commit();await push_room(s,room)
                    elif kind=="TRANSFER":
                        await ws.send_json({"type":"ERROR","message":"Host transfer is disabled. Only administrators can host."})
                    elif kind=="REMOVE" and host:
                        target=event.get("user_id")
                        if isinstance(target,str) and target!=user_id:
                            target_member=s.scalar(select(Participant).where(Participant.room_id==room_id,Participant.user_id==target))
                            if target_member is None or target_member.role=="removed":
                                await ws.send_json({"type":"ERROR","message":"This member is no longer in the room."})
                                continue
                            # Keep a durable removal marker. A known room code must not
                            # let a removed member immediately regain access.
                            target_member.role="removed"
                            target_user=s.get(User,target)
                            s.add(Message(room_id=room_id,user_id=user_id,kind="system",message=target_user.username+" was removed by the host."))
                            s.commit()
                            peer=connections[room_id].pop(target,None);buffering[room_id].discard(target);voice_members[room_id].discard(target)
                            if peer:
                                try:
                                    await peer.send_json({"type":"REMOVED"})
                                    await peer.close(code=1008,reason="Removed from room")
                                except Exception: pass
                            if room_id in group_paused and not buffering[room_id] and state and movie:
                                transition(state,"PLAY",at+0.2,movie.duration);group_paused.discard(room_id);s.commit()
                            await push_room(s,room)
                    elif kind in {"LEAVE","CLOSE"}:
                        if host:
                            await close_room_sessions(s,room)
                        elif kind=="CLOSE":
                            await ws.send_json({"type":"ERROR","message":"Only the host can close this room."})
                            continue
                        # A viewer stepping out retains membership and can rejoin.
                        break
    except HTTPException as exc:
        try:
            await ws.send_json({"type":"ERROR","message":str(exc.detail)})
            await ws.close(code=1008)
        except Exception: pass
    except (WebSocketDisconnect, asyncio.TimeoutError, ValueError, TypeError, RuntimeError):
        try: await ws.close(code=1000)
        except Exception: pass
    finally:
        if room_id:
            async with locks[room_id]:
                if connections.get(room_id,{}).get(user_id) is ws:
                    connections[room_id].pop(user_id,None);buffering[room_id].discard(user_id);voice_members[room_id].discard(user_id)
                    with Session() as s:
                        room=s.get(Room,room_id)
                        if room and room.status=="open":
                            if room_id in group_paused and not buffering[room_id]:
                                state=s.get(State,room_id) if room.movie_id else None;movie=s.get(Movie,room.movie_id) if room.movie_id else None
                                if state and movie: transition(state,"PLAY",time.time()+0.2,movie.duration)
                                group_paused.discard(room_id);s.commit()
                            await push_room(s,room)
