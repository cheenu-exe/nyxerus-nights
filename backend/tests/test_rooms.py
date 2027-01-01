import os
import tempfile
import time
from pathlib import Path

_TEST_DB = tempfile.TemporaryDirectory(prefix="nyxerus-tests-")
os.environ["DATABASE_URL"] = "sqlite:///" + (Path(_TEST_DB.name) / "test.db").as_posix()
os.environ.setdefault("SUPABASE_URL","https://test.invalid")
os.environ.setdefault("SUPABASE_PUBLISHABLE_KEY","test-key")
os.environ.setdefault("FRONTEND_ORIGIN","http://localhost:3000")
os.environ["ADMIN_EMAILS"]="viewer@example.test"  # Legacy misconfiguration must grant no access.

from fastapi.testclient import TestClient
from app import main, security
from app.db import Base, engine, Session, Movie

def identity_email(token):
    return "cheenu.exe@gmail.com" if token in {"host","unverified"} else token+"@example.test"


def test_room_auth_and_three_websocket_clients(monkeypatch):
    # This verifies the coordinator using a test identity provider and local database,
    # not live Supabase or real video playback.
    Base.metadata.create_all(engine)
    def fake_identity(token):
        return {"id": token,"email":identity_email(token),
                "email_confirmed_at":None if token=="unverified" else "2026-01-01T00:00:00Z",
                "user_metadata":{"username":token,"admin":True}}
    monkeypatch.setattr(main,"verify_token",fake_identity)
    monkeypatch.setattr(security,"verify_token",fake_identity)
    monkeypatch.setattr(main,"signed_url",lambda movie:"https://example.invalid/authorized-object")
    with Session() as db:
        movie=Movie(title="Rights-cleared test",description="",object_key="test-"+str(time.time()),
            file_size=100,duration=300,resolution="1920x1080",video_codec="h264",audio_codec="aac",
            bitrate=100,mime_type="video/mp4",sha256="0"*64)
        db.add(movie);db.commit();movie_id=movie.id
    headers=lambda token: {"Authorization":"Bearer "+token}
    with TestClient(main.app) as client:
        assert client.get("/api/movies").status_code==401
        assert client.get("/api/auth/me",headers=headers("viewer")).json()["admin"] is False
        assert client.get("/api/auth/me",headers=headers("unverified")).json()["admin"] is False
        profile = client.get("/api/auth/me",headers=headers("host")).json()
        assert profile["admin"] is True and profile["email_verified"] is True and profile["email"] == "cheenu.exe@gmail.com"
        assert client.get("/api/auth/me",headers=headers("unverified")).json()["email_verified"] is False
        assert client.post("/api/rooms",headers=headers("viewer"),json={"movie_id":movie_id}).status_code==403
        assert client.post("/api/rooms",headers=headers("unverified"),json={"movie_id":movie_id}).status_code==403
        assert client.get("/api/movies",headers=headers("viewer")).status_code==403
        assert client.get("/api/movies/"+movie_id,headers=headers("viewer")).status_code==403
        assert client.get("/api/media/"+movie_id+"/metadata",headers=headers("viewer")).status_code==403
        assert client.delete("/api/movies/"+movie_id,headers=headers("viewer")).status_code==403
        assert client.post("/api/movies/upload",headers=headers("viewer"),files={"file":("test.mp4",b"test","video/mp4")},data={"title":"test","rights_confirmed":"true"}).status_code==403
        r=client.post("/api/rooms",headers=headers("host"),json={"movie_id":movie_id})
        assert r.status_code==201,r.text
        assert client.get("/api/rooms",headers=headers("host")).status_code==200
        profile=client.patch("/api/auth/profile",headers=headers("host"),json={"username":"Cinema Host"})
        assert profile.status_code==200 and profile.json()["username"]=="Cinema Host"
        code=r.json()["code"]
        assert client.get("/api/rooms/"+code,headers=headers("viewer")).status_code==403
        assert client.post("/api/media/"+movie_id+"/authorize",headers=headers("viewer"),json={"room_code":code}).status_code==403
        assert client.post("/api/media/"+movie_id+"/authorize",headers=headers("host"),json={"room_code":code}).json()["url"]=="https://example.invalid/authorized-object"
        assert client.post("/api/rooms/"+code+"/join").status_code==401
        assert client.post("/api/rooms/"+code+"/join",headers=headers("unverified")).status_code==403
        assert client.post("/api/rooms/000000000000/join",headers=headers("viewer")).status_code==404
        assert client.post("/api/rooms/"+code+"/invite",headers=headers("host"),json={"email":"third@example.test"}).status_code==404
        formatted="-".join(code[i:i+4].lower() for i in range(0,len(code),4))
        for viewer in ["viewer","third"]:
            assert client.post("/api/rooms/"+formatted+"/join",headers=headers(viewer)).status_code==200
            repeat=client.post("/api/rooms/"+code+"/join",headers=headers(viewer))
            assert repeat.status_code==200
            assert sum(p["id"]==viewer for p in repeat.json()["participants"])==1
        assert client.post("/api/rooms/"+code+"/close",headers=headers("viewer")).status_code==403
        route="/ws/rooms/"+code
        origin={"Origin":"http://localhost:3000"}
        with client.websocket_connect(route,headers=origin) as h:
            h.send_json({"token":"host"});assert h.receive_json()["type"]=="ROOM"
            with client.websocket_connect(route,headers=origin) as v:
                v.send_json({"token":"viewer"});v.receive_json();h.receive_json()
                with client.websocket_connect(route,headers=origin) as t:
                    t.send_json({"token":"third"})
                    t.receive_json();h.receive_json();v.receive_json()
                    h.send_json({"type":"TRANSFER","user_id":"viewer"})
                    assert h.receive_json()["type"]=="ERROR"
                    h.send_json({"type":"PLAY","revision":0})
                    states=[ws.receive_json()["state"] for ws in [h,v,t]]
                    assert all(state==states[0] for state in states)
                    assert states[0]["status"]=="playing"
                    v.send_json({"type":"SEEK","revision":1,"position":100})
                    assert v.receive_json()["state"]["revision"]==1
                    t.send_json({"type":"BUFFERING"})
                    events=[ws.receive_json()["room"] for ws in [h,v,t]]
                    assert all(r["state"]["status"]=="playing" for r in events)
                    assert all(any(p["id"]=="third" and p["buffering"] for p in r["participants"]) for r in events)

                    # A distinct immediate chat/reaction must not be dropped by a shared throttle.
                    v.send_json({"type":"CHAT","text":"Room code works"})
                    v.send_json({"type":"REACTION","emoji":"✨"})
                    for ws in [h,v,t]:
                        assert ws.receive_json()["message"]["text"]=="Room code works"
                        assert ws.receive_json()["emoji"]=="✨"
                    h.send_json({"type":"LEAVE"})
                    for ws in [h,v,t]:
                        assert ws.receive_json()["type"]=="CLOSED"
        assert client.get("/api/rooms/"+code,headers=headers("viewer")).status_code==404


def test_admin_upload_progress(monkeypatch):
    """Mock storage, not progress: exercise actual file staging and callback math."""
    from uuid import uuid4
    from types import SimpleNamespace
    from app import media, upload_progress
    Base.metadata.create_all(engine)
    def fake_identity(token):
        return {"id":token,"email":identity_email(token),"email_confirmed_at":"2026-01-01T00:00:00Z"}
    monkeypatch.setattr(security,"verify_token",fake_identity)
    upload_id=str(uuid4())
    route="/api/movies/uploads/"+upload_id
    host={"Authorization":"Bearer host"}
    viewer={"Authorization":"Bearer viewer"}
    content=b"rights-cleared-test-bytes"
    probe=b'{"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080}],"format":{"duration":"10","bit_rate":"100"}}'
    monkeypatch.setattr(media.subprocess,"run",lambda *args,**kwargs: SimpleNamespace(stdout=probe))
    class FakeStorage:
        def upload_file(self,path,bucket,key,ExtraArgs,Callback):
            assert Path(path).read_bytes()==content
            assert upload_progress.read("host",upload_id)=={"stage":"saving","loaded":0,"total":len(content)}
            Callback(8)
            assert upload_progress.read("host",upload_id)["loaded"]==8
            Callback(-2)  # boto retries can correct the number of transferred bytes
            Callback(len(content)-6)
            assert upload_progress.read("host",upload_id)["loaded"]==len(content)
            assert upload_progress.read("viewer",upload_id) is None
    monkeypatch.setattr(media,"client",lambda:FakeStorage())
    with TestClient(main.app) as client:
        assert client.get(route,headers=host).status_code==404
        assert client.get(route,headers=viewer).status_code==403
        result=client.post("/api/movies/upload",headers=host,files={"file":("test.mp4",content,"video/mp4")},data={"title":"Test upload","rights_confirmed":"true","upload_id":upload_id})
        assert result.status_code==201,result.text
        assert result.json()["file_size"]==len(content)
        assert client.get(route,headers=host).json()=={"stage":"complete","loaded":len(content),"total":len(content),"movie":result.json()}
        assert client.get(route,headers=viewer).status_code==403
        assert client.post("/api/movies/upload",headers=host,files={"file":("test.mp4",content,"video/mp4")},data={"title":"Duplicate","rights_confirmed":"true","upload_id":upload_id}).status_code==409
        bad_id=str(uuid4())
        failed=client.post("/api/movies/upload",headers=host,files={"file":("bad.txt",b"test","text/plain")},data={"title":"Invalid","rights_confirmed":"true","upload_id":bad_id})
        assert failed.status_code==400
        assert client.get("/api/movies/uploads/"+bad_id,headers=host).json()["stage"]=="failed"


def test_lounge_and_theater_modes(monkeypatch):
    Base.metadata.create_all(engine)
    def fake_identity(token):
        return {"id":token,"email":identity_email(token),"email_confirmed_at":"2026-01-01T00:00:00Z"}
    monkeypatch.setattr(main,"verify_token",fake_identity)
    monkeypatch.setattr(security,"verify_token",fake_identity)
    monkeypatch.setattr(main,"signed_url",lambda movie:"https://example.invalid/authorized")
    with Session() as db:
        movie=Movie(title="Authorized sample",description="",object_key="lounge-test-"+str(time.time()),
            file_size=100,duration=300,resolution="1920x1080",video_codec="h264",audio_codec="aac",
            bitrate=100,mime_type="video/mp4",sha256="0"*64)
        db.add(movie);db.commit();movie_id=movie.id
    host={"Authorization":"Bearer host"};viewer={"Authorization":"Bearer loungeviewer"}
    origin={"Origin":"http://localhost:3000"}
    with TestClient(main.app) as client:
        assert client.post("/api/rooms",headers=viewer,json={"name":"Nope","movie_id":None}).status_code==403
        result=client.post("/api/rooms",headers=host,json={"name":"After Hours","movie_id":None})
        assert result.status_code==201,result.text
        room=result.json();code=room["code"]
        assert room["name"]=="After Hours" and room["mode"]=="lounge"
        assert room["movie"] is None and room["state"] is None
        assert client.post("/api/media/"+movie_id+"/authorize",headers=host,json={"room_code":code}).status_code==403
        assert client.post("/api/rooms/"+code+"/join",headers=viewer).status_code==200
        assert client.get("/api/rooms/"+code+"/voice-config",headers=viewer).status_code==200
        route="/ws/rooms/"+code
        with client.websocket_connect(route,headers=origin) as h:
            h.send_json({"token":"host"});h.receive_json()
            with client.websocket_connect(route,headers=origin) as v:
                v.send_json({"token":"loungeviewer"});v.receive_json();h.receive_json()
                v.send_json({"type":"PING","nonce":"1"})
                assert v.receive_json()["state"] is None
                v.send_json({"type":"SET_MOVIE","movie_id":movie_id})
                assert v.receive_json()["type"]=="ERROR"
                h.send_json({"type":"SET_MOVIE","movie_id":movie_id})
                for ws in (h,v):
                    event=ws.receive_json()
                    assert event["room"]["mode"]=="theater"
                    assert event["room"]["state"]["status"]=="paused"
                assert client.post("/api/media/"+movie_id+"/authorize",headers=viewer,json={"room_code":code}).status_code==200
                time.sleep(.05);h.send_json({"type":"SET_MOVIE","movie_id":None})
                for ws in (h,v):
                    event=ws.receive_json()
                    assert event["room"]["mode"]=="lounge" and event["room"]["state"] is None
                assert client.post("/api/media/"+movie_id+"/authorize",headers=viewer,json={"room_code":code}).status_code==403
                v.send_json({"type":"VOICE","enabled":True})
                for ws in (h,v):
                    event=ws.receive_json()
                    assert any(p["id"]=="loungeviewer" and p["voice"] for p in event["room"]["participants"])
                time.sleep(.05);v.send_json({"type":"REACTION","emoji":"✨"})
                for ws in (h,v):
                    assert ws.receive_json()["emoji"]=="✨"
                h.send_json({"type":"CLOSE"})
                for ws in (h,v): assert ws.receive_json()["type"]=="CLOSED"


def test_background_upload_and_actionable_r2_failure(monkeypatch):
    from uuid import uuid4
    from types import SimpleNamespace
    from botocore.exceptions import ClientError
    from boto3.exceptions import S3UploadFailedError
    from app import media
    Base.metadata.create_all(engine)
    monkeypatch.setattr(security, "verify_token", lambda token: {
        "id": token, "email": identity_email(token), "email_confirmed_at": "2026-01-01T00:00:00Z"})
    probe = b'{"streams":[{"codec_type":"video","codec_name":"h264","width":640,"height":480}],"format":{"duration":"10","bit_rate":"N/A"}}'
    monkeypatch.setattr(media.subprocess, "run", lambda *args, **kwargs: SimpleNamespace(stdout=probe))
    host = {"Authorization":"Bearer host", "Origin":"http://localhost:3000"}
    viewer = {"Authorization":"Bearer viewer"}
    paths = []

    class FakeStorage:
        def __init__(self, fail=False):
            self.fail = fail
        def upload_file(self, path, bucket, key, ExtraArgs, Callback):
            paths.append(Path(path))
            assert Path(path).read_bytes() == b"test video"
            if self.fail:
                try:
                    raise ClientError({"Error":{"Code":"AccessDenied","Message":"sensitive provider error"}}, "PutObject")
                except ClientError as exc:
                    raise S3UploadFailedError("storage failed") from exc
            Callback(len(b"test video"))

    with TestClient(main.app) as client:
        for fail in (False, True):
            monkeypatch.setattr(media, "client", lambda: FakeStorage(fail))
            upload_id = str(uuid4())
            data = {"title":"Async test "+upload_id,"rights_confirmed":"true","upload_id":upload_id,"background":"true"}
            files = {"file":("sample.mp4",b"test video","video/mp4")}
            accepted = client.post("/api/movies/upload", headers=host, data=data, files=files)
            assert accepted.status_code == 202, accepted.text
            assert accepted.json() == {"accepted":True,"upload_id":upload_id}
            assert accepted.headers["access-control-allow-origin"] == host["Origin"]
            progress = client.get("/api/movies/uploads/"+upload_id, headers=host).json()
            assert client.get("/api/movies/uploads/"+upload_id, headers=viewer).status_code == 403
            library = client.get("/api/movies",headers=host).json()
            if fail:
                assert progress["stage"] == "failed"
                assert "Object Read & Write" in progress["error"]
                assert "sensitive provider error" not in progress["error"]
                assert not any(m["title"] == data["title"] for m in library)
            else:
                assert progress["stage"] == "complete"
                assert progress["movie"]["bitrate"] == 8
                assert progress["movie"] in library
            assert not paths[-1].exists()
            assert client.post("/api/movies/upload",headers=host,data=data,files=files).status_code == 409

        # The synchronous compatibility path also returns a CORS-visible error.
        data = {"title":"Sync failure","rights_confirmed":"true","upload_id":str(uuid4())}
        failure = client.post("/api/movies/upload",headers=host,data=data,files=files)
        assert failure.status_code == 502, failure.text
        assert failure.headers["access-control-allow-origin"] == host["Origin"]
        assert "Object Read & Write" in failure.json()["detail"]
        assert not paths[-1].exists()


def test_storage_configuration_and_compatibility(monkeypatch):
    from types import SimpleNamespace
    from app import media
    cfg = SimpleNamespace(r2_account_id="acct",r2_bucket="private",r2_access_key_id="sample",r2_secret_access_key="sample")
    monkeypatch.setattr(media, "settings", lambda: cfg)
    captured = {}
    monkeypatch.setattr(media.boto3, "client", lambda *args, **kwargs: captured.update(kwargs))
    media.client()
    assert captured["config"].request_checksum_calculation == "when_required"
    assert captured["config"].response_checksum_validation == "when_required"
    assert captured["config"].s3["addressing_style"] == "path"
    cfg.r2_bucket = ""
    from fastapi import HTTPException
    import pytest
    with pytest.raises(HTTPException) as err:
        media.client()
    assert err.value.status_code == 503
    assert "R2_BUCKET" in err.value.detail


def test_room_code_removal_rejoin_capacity_and_reliable_close(monkeypatch):
    from fastapi import WebSocketDisconnect
    import pytest
    Base.metadata.create_all(engine)
    def identity(token):
        return {"id": token,"email":identity_email(token),"email_confirmed_at":"2026-01-01T00:00:00Z"}
    monkeypatch.setattr(main,"verify_token",identity)
    monkeypatch.setattr(security,"verify_token",identity)
    auth=lambda who:{"Authorization":"Bearer "+who}
    origin={"Origin":"http://localhost:3000"}
    with TestClient(main.app) as client:
        created=client.post("/api/rooms",headers=auth("host"),json={"name":"Code-only room"})
        code=created.json()["code"];route="/api/rooms/"+code;ws_route="/ws/rooms/"+code
        assert len(code)==12 and created.status_code==201
        assert client.post(route+"/join",headers=auth("member1")).status_code==200
        for i in range(2,8):
            assert client.post(route+"/join",headers=auth("member"+str(i))).status_code==200
        assert client.post(route+"/join",headers=auth("overflow")).status_code==409
        with client.websocket_connect(ws_route,headers=origin) as host:
            host.send_json({"token":"host"});host.receive_json()
            with client.websocket_connect(ws_route,headers=origin) as viewer:
                viewer.send_json({"token":"member1"});viewer.receive_json();host.receive_json()
                # Joining from another tab closes the first socket deliberately.
                with client.websocket_connect(ws_route,headers=origin) as replacement:
                    replacement.send_json({"token":"member1"})
                    assert replacement.receive_json()["type"]=="ROOM";host.receive_json()
                    with pytest.raises(WebSocketDisconnect) as disconnected:
                        viewer.receive_json()
                    assert disconnected.value.code==4001
                    # Viewer cannot close the room.
                    replacement.send_json({"type":"CLOSE"})
                    assert replacement.receive_json()["type"]=="ERROR"
                    # Viewer retains membership after stepping out.
                    replacement.send_json({"type":"LEAVE"})
                event=host.receive_json()
                assert event["type"]=="ROOM"
                assert not next(p for p in event["room"]["participants"] if p["id"]=="member1")["online"]
            assert client.post(route+"/join",headers=auth("member1")).status_code==200
            with client.websocket_connect(ws_route,headers=origin) as viewer:
                viewer.send_json({"token":"member1"});viewer.receive_json();host.receive_json()
                host.send_json({"type":"REMOVE","user_id":"member1"})
                assert viewer.receive_json()["type"]=="REMOVED"
                assert all(p["id"]!="member1" for p in host.receive_json()["room"]["participants"])
            assert client.get(route,headers=auth("member1")).status_code==403
            assert client.post(route+"/join",headers=auth("member1")).status_code==403
            assert all(r["code"]!=code for r in client.get("/api/rooms",headers=auth("member1")).json())
            assert client.post(route+"/join",headers=auth("overflow")).status_code==200
            assert client.post(route+"/close",headers=auth("host")).status_code==200
            assert host.receive_json()["type"]=="CLOSED"
        assert client.post(route+"/join",headers=auth("overflow")).status_code==404


def test_host_share_link_private_history_and_system_activity(monkeypatch):
    from app import main,security
    Base.metadata.create_all(engine)
    def identity(token):
        return {"id":token,"email":identity_email(token),"email_confirmed_at":"2026-01-01T00:00:00Z","user_metadata":{"username":token}}
    monkeypatch.setattr(main,"verify_token",identity)
    monkeypatch.setattr(security,"verify_token",identity)
    monkeypatch.setattr(main,"signed_url",lambda movie:"https://example.invalid/private-authorized-test")
    with Session() as db:
        movie=Movie(title="Original share test",description="",object_key="share-test-"+str(time.time()),
          file_size=200,duration=90,resolution="320x180",video_codec="h264",audio_codec="aac",
          bitrate=100,mime_type="video/mp4",sha256="0"*64)
        db.add(movie);db.commit();movie_id=movie.id
    auth=lambda who:{"Authorization":"Bearer "+who}
    with TestClient(main.app) as client:
        created=client.post("/api/rooms",headers=auth("host"),json={"movie_id":movie_id,"name":"Share test"})
        assert created.status_code==201,created.text
        assert created.json()["messages"][0]["kind"]=="system"
        code=created.json()["code"];route="/api/rooms/"+code
        assert client.post(route+"/share").status_code==401
        assert client.post(route+"/share",headers=auth("shareviewer")).status_code==403
        link=client.post(route+"/share",headers=auth("host"))
        assert link.json()=={"code":code,"url":"http://localhost:3000/room/"+code}
        assert client.get("/api/history",headers=auth("shareviewer")).json()==[]
        assert client.post("/api/media/"+movie_id+"/authorize",headers=auth("shareviewer"),json={"room_code":code}).status_code==403
        joined=client.post(route+"/join",headers=auth("shareviewer"))
        assert joined.status_code==200
        assert sum(m["kind"]=="system" and m["text"]=="shareviewer joined the room." for m in joined.json()["messages"])==1
        repeated=client.post(route+"/join",headers=auth("shareviewer"))
        assert sum(m["kind"]=="system" and m["text"]=="shareviewer joined the room." for m in repeated.json()["messages"])==1
        for _ in range(2):
            assert client.post("/api/media/"+movie_id+"/authorize",headers=auth("shareviewer"),json={"room_code":code}).status_code==200
        recent=client.get("/api/history",headers=auth("shareviewer")).json()
        assert len(recent)==1 and recent[0]["movie"]["id"]==movie_id and recent[0]["room_code"]==code
        assert "url" not in recent[0] and "object_key" not in recent[0]["movie"]
        assert client.get("/api/history",headers=auth("shareoutsider")).json()==[]
        assert client.get("/api/movies",headers=auth("shareviewer")).status_code==403
        assert client.post(route+"/close",headers=auth("host")).status_code==200
        assert client.get("/api/history",headers=auth("shareviewer")).json()[0]["room_code"] is None
        assert client.post(route+"/share",headers=auth("host")).status_code==404


def test_group_wait_when_viewer_already_buffering(monkeypatch):
    Base.metadata.create_all(engine)
    def identity(token):
        return {"id":token,"email":identity_email(token),"email_confirmed_at":"2026-01-01T00:00:00Z"}
    monkeypatch.setattr(main,"verify_token",identity)
    monkeypatch.setattr(security,"verify_token",identity)
    with Session() as db:
        m=Movie(title="Group wait test",description="",object_key="group-test-"+str(time.time()),
          file_size=200,duration=90,resolution="320x180",video_codec="h264",audio_codec="aac",
          bitrate=100,mime_type="video/mp4",sha256="0"*64)
        db.add(m);db.commit();movie_id=m.id
    auth=lambda who:{"Authorization":"Bearer "+who}
    origin={"Origin":"http://localhost:3000"}
    with TestClient(main.app) as client:
        created=client.post("/api/rooms",headers=auth("host"),json={"movie_id":movie_id})
        assert created.status_code==201
        code=created.json()["code"]
        assert client.post("/api/rooms/"+code+"/join",headers=auth("groupviewer")).status_code==200
        with client.websocket_connect("/ws/rooms/"+code,headers=origin) as h:
            h.send_json({"token":"host"});h.receive_json()
            with client.websocket_connect("/ws/rooms/"+code,headers=origin) as v:
                v.send_json({"token":"groupviewer"});v.receive_json();h.receive_json()
                h.send_json({"type":"PLAY","revision":0})
                assert h.receive_json()["state"]["status"]=="playing"
                assert v.receive_json()["state"]["status"]=="playing"
                v.send_json({"type":"BUFFERING"})
                assert h.receive_json()["room"]["state"]["status"]=="playing"
                v.receive_json()
                h.send_json({"type":"GROUP_WAIT","enabled":True})
                a=h.receive_json()["room"];b=v.receive_json()["room"]
                assert a["state"]["status"]==b["state"]["status"]=="paused"
                h.send_json({"type":"PLAY","revision":a["state"]["revision"]})
                assert h.receive_json()["room"]["state"]["status"]=="paused"
                assert v.receive_json()["room"]["state"]["status"]=="paused"
                v.send_json({"type":"READY"})
                assert h.receive_json()["room"]["state"]["status"]=="playing"
                assert v.receive_json()["room"]["state"]["status"]=="playing"
                h.send_json({"type":"CLOSE"})
                assert h.receive_json()["type"]==v.receive_json()["type"]=="CLOSED"


def test_scheduled_show_auto_start_share_and_late_join(monkeypatch):
    from datetime import timedelta
    from app.db import Room, State, now
    from app.sync import position
    from sqlalchemy import select
    main.join_attempts.clear()
    Base.metadata.create_all(engine)
    def fake_identity(token):
        return {"id":token,"email":identity_email(token),"email_confirmed_at":"2026-01-01T00:00:00Z"}
    monkeypatch.setattr(main,"verify_token",fake_identity);monkeypatch.setattr(security,"verify_token",fake_identity)
    with Session() as s:
        m=Movie(title="Scheduled test clip",description="",object_key="scheduled-"+str(time.time()),file_size=999,duration=120,resolution="320x180",video_codec="vp8",audio_codec="none",bitrate=1000,mime_type="video/webm",sha256="0"*64)
        s.add(m);s.commit();mid=m.id
    host={"Authorization":"Bearer host"};viewer={"Authorization":"Bearer schedule-viewer"};other={"Authorization":"Bearer schedule-other"}
    starts=now()+timedelta(minutes=5)
    body={"movie_id":mid,"name":"Future screening","scheduled_at":starts.isoformat()}
    with TestClient(main.app) as c:
        assert c.post("/api/rooms",headers=viewer,json=body).status_code==403
        assert c.post("/api/rooms",headers=host,json={**body,"scheduled_at":now().isoformat()}).status_code==422
        r=c.post("/api/rooms",headers=host,json=body);assert r.status_code==201,r.text
        code=r.json()["code"];assert r.json()["started_at"] is None
        assert c.post("/api/rooms/"+code+"/share",headers=host).json()["url"].endswith("/room/"+code)
        assert c.get("/api/schedules",headers=other).json()==[]
        joined=c.post("/api/rooms/"+code+"/join",headers=viewer);assert joined.status_code==200
        assert c.get("/api/schedules",headers=viewer).json()[0]["status"]=="scheduled"
        assert c.post("/api/rooms/"+code+"/share",headers=viewer).status_code==403
        with c.websocket_connect("/ws/rooms/"+code,headers={"Origin":"http://localhost:3000"}) as ws:
            ws.send_json({"token":"host"});ws.receive_json()
            ws.send_json({"type":"PLAY","revision":0});assert ws.receive_json()["state"]["status"]=="paused"
            ws.send_json({"type":"LEAVE"})
        assert c.get("/api/rooms/"+code,headers=host).status_code==200
        # Advance the real durable scheduler, without sleeping five minutes.
        c.portal.call(main.scheduler_tick,starts+timedelta(seconds=30))
        late=c.post("/api/rooms/"+code+"/join",headers=other).json()
        assert late["started_at"] is not None and late["state"]["status"]=="playing"
        with Session() as s:
            room=s.scalar(select(Room).where(Room.room_code==code))
            st=s.get(State,room.id)
            assert abs(position(st,(starts+timedelta(seconds=30)).timestamp(),120)-30)<.01
        c.portal.call(main.scheduler_tick,starts+timedelta(seconds=121))
        c.portal.call(main.scheduler_tick,starts+timedelta(seconds=122))
        finished=c.get("/api/rooms/"+code,headers=viewer).json()
        assert finished["completed_at"] is not None and finished["state"]["position"]==120
        assert sum("has started" in x["text"] for x in finished["messages"])==1
        assert c.get("/api/schedules",headers=viewer).json()[0]["status"]=="done"
        assert c.post("/api/rooms/"+code+"/close",headers=host).status_code==200


def test_external_sources_grants_and_metadata(monkeypatch):
    from app import external_media
    from types import SimpleNamespace
    import io
    main.join_attempts.clear()
    Base.metadata.create_all(engine)
    def fake_identity(token):
        return {"id":token,"email":identity_email(token),"email_confirmed_at":"2026-01-01T00:00:00Z"}
    monkeypatch.setattr(main,"verify_token",fake_identity);monkeypatch.setattr(security,"verify_token",fake_identity)
    def fake_probe(url):
        normalized,kind=external_media.normalize(url)
        return {"url":normalized,"source_kind":kind,"mime_type":"video/mp4","file_size":12}
    monkeypatch.setattr(external_media,"probe",fake_probe)
    class FakeResponse(io.BytesIO):
        status=206
        def getheader(self,name,default=None):
            return {"Content-Length":"12","Content-Range":"bytes 0-11/12"}.get(name,default)
    monkeypatch.setattr(external_media,"open_range",lambda url,byte_range:(SimpleNamespace(close=lambda:None),FakeResponse(b"0123456789ab")))
    admin={"Authorization":"Bearer host"};viewer={"Authorization":"Bearer external-viewer"}
    url="https://drive.google.com/file/d/testFileId012/view"
    payload={"url":url,"title":"Authorized source","duration":120,"rights_confirmed":True,"genre":"Documentary","year":2026,"rating":"General"}
    with TestClient(main.app) as c:
        assert c.post("/api/movies/external/probe",headers=viewer,json={"url":url}).status_code==403
        assert c.post("/api/movies/external",headers=viewer,json=payload).status_code==403
        assert c.post("/api/movies/external",headers=admin,json={**payload,"rights_confirmed":False}).status_code==422
        created=c.post("/api/movies/external",headers=admin,json=payload)
        assert created.status_code==201,created.text
        movie=created.json();mid=movie["id"]
        assert movie["genre"]=="Documentary" and movie["year"]==2026 and movie["source_kind"]=="drive"
        assert "source_url" not in movie and "object_key" not in movie
        public=c.get("/api/catalog",headers=viewer).json()
        assert any(m["id"]==mid for m in public)
        assert all("source_url" not in m and "object_key" not in m and "sha256" not in m for m in public)
        assert c.patch("/api/movies/"+mid,headers=viewer,json={"title":"bad"}).status_code==403
        updated=c.patch("/api/movies/"+mid,headers=admin,json={"title":"New title","genre":"Education","year":2025})
        assert updated.json()["genre"]=="Education"
        code=c.post("/api/rooms",headers=admin,json={"movie_id":mid}).json()["code"]
        assert c.post("/api/media/"+mid+"/authorize",headers=viewer,json={"room_code":code}).status_code==403
        assert c.get("/api/media/"+mid+"/stream",params={"grant":"invalid"}).status_code==403
        assert c.post("/api/rooms/"+code+"/join",headers=viewer).status_code==200
        grant=c.post("/api/media/"+mid+"/authorize",headers=viewer,json={"room_code":code}).json()["url"]
        assert "google" not in grant and grant.startswith("/api/media/")
        head=c.head(grant);assert head.status_code==200 and head.headers["content-length"]=="12"
        streamed=c.get(grant,headers={"Range":"bytes=0-11"})
        assert streamed.status_code==206 and streamed.content==b"0123456789ab"
        assert c.get(grant,headers={"Range":"bytes=0-1,4-5"}).status_code==416
        assert c.delete("/api/movies/"+mid,headers=admin).status_code==409
        assert c.post("/api/rooms/"+code+"/close",headers=admin).status_code==200
        assert c.get(grant).status_code==403
        assert c.delete("/api/movies/"+mid,headers=admin).status_code==200


def test_external_host_dns_and_container_validation(monkeypatch):
    from app import external_media as x
    import pytest,socket
    from fastapi import HTTPException
    for url in ["http://drive.google.com/file/d/01234567890/view","https://127.0.0.1/video.mp4","https://drive.google.com.evil.test/a","https://user@drive.google.com/a","https://drive.google.com:8443/a"]:
        with pytest.raises(HTTPException): x.check_url(url)
    url,kind=x.normalize("https://www.dropbox.com/scl/fi/id/file.mp4?rlkey=abc&dl=0")
    assert kind=="dropbox" and "raw=1" in url and "rlkey=abc" in url
    monkeypatch.setattr(socket,"getaddrinfo",lambda *args,**kwargs:[(2,1,6,"",("127.0.0.1",443))])
    with pytest.raises(HTTPException): x.public_address("drive.google.com")
    with pytest.raises(HTTPException): x.container(b"<html>page</html>")
    assert x.container(b"\x00\x00\x00\x18ftypisom")=="video/mp4"
    assert x.container(b"RIFF0000AVI ")=="video/x-msvideo"


def test_single_owner_identity_and_upstream_failures(monkeypatch):
    from types import SimpleNamespace
    import httpx
    from fastapi import HTTPException
    assert security.is_admin(SimpleNamespace(email="CHEENU.EXE@gmail.com",email_verified=True))
    assert not security.is_admin(SimpleNamespace(email="cheenu.exe@gmail.com",email_verified=False))
    assert not security.is_admin(SimpleNamespace(email="viewer@example.test",email_verified=True))
    for status,expected in [(503,503),(429,503),(401,401)]:
        monkeypatch.setattr(security.httpx,"get",lambda *a,**k: httpx.Response(status))
        try:
            security.verify_token("test")
            assert False, "Unsuccessful provider response must not authenticate identity"
        except HTTPException as error:
            assert error.status_code==expected


def test_dashboard_bootstrap_uses_one_verified_identity(monkeypatch):
    from collections import Counter
    calls=Counter()
    def verify(token):
        calls[token]+=1
        return {"id":token,"email":identity_email(token),
                "email_confirmed_at":None if token=="unverified" else "2026-01-01T00:00:00Z",
                "user_metadata":{"admin":True,"username":token}}
    monkeypatch.setattr(security,"verify_token",verify)
    with TestClient(main.app) as c:
        assert c.get("/api/bootstrap").status_code==401
        for token in ("host","viewer","unverified"):
            headers={"Authorization":"Bearer "+token}
            response=c.get("/api/bootstrap",headers=headers)
            assert response.status_code==200 and "no-store" in response.headers["Cache-Control"]
            assert calls[token]==1
            payload=response.json()
            assert payload["user"]["id"]==token
            assert payload["user"]["admin"]==(token=="host")
            assert payload["user"]["email_verified"]==(token!="unverified")
            if token=="unverified":
                assert all(payload[k]==[] for k in ("rooms","history","schedules","movies"))
                assert payload["storage"] is None
                continue
            assert payload["rooms"]==c.get("/api/rooms",headers=headers).json()
            assert payload["history"]==c.get("/api/history",headers=headers).json()
            assert payload["schedules"]==c.get("/api/schedules",headers=headers).json()
            if token=="host":
                assert payload["movies"]==c.get("/api/movies",headers=headers).json()
                assert payload["storage"]==c.get("/api/admin/storage",headers=headers).json()
            else:
                assert payload["storage"] is None
                assert payload["movies"]==c.get("/api/catalog",headers=headers).json()
                assert all("sha256" not in m and "source_kind" not in m for m in payload["movies"])
