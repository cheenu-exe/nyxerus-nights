import os
import tempfile
import time
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "sqlite:///" + (Path(tempfile.gettempdir()) / f"nyxerus-test-{os.getpid()}.db").as_posix())
os.environ.setdefault("SUPABASE_URL","https://test.invalid")
os.environ.setdefault("SUPABASE_PUBLISHABLE_KEY","test-key")
os.environ.setdefault("FRONTEND_ORIGIN","http://localhost:3000")

from fastapi.testclient import TestClient
from app import main, security
from app.db import Base, engine, Session, Movie

def test_room_auth_and_three_websocket_clients(monkeypatch):
    # This verifies the coordinator using a test identity provider and local database,
    # not live Supabase or real video playback.
    Base.metadata.create_all(engine)
    def fake_identity(token):
        return {"id": token,"email":token+"@example.test","user_metadata":{"username":token}}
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
        r=client.post("/api/rooms",headers=headers("host"),json={"movie_id":movie_id,"password":"test"})
        assert r.status_code==201,r.text
        assert client.get("/api/rooms",headers=headers("host")).status_code==200
        profile=client.patch("/api/auth/profile",headers=headers("host"),json={"username":"Cinema Host"})
        assert profile.status_code==200 and profile.json()["username"]=="Cinema Host"
        code=r.json()["code"]
        assert client.get("/api/rooms/"+code,headers=headers("viewer")).status_code==403
        assert client.post("/api/media/"+movie_id+"/authorize",headers=headers("viewer"),json={"room_code":code}).status_code==403
        assert client.post("/api/media/"+movie_id+"/authorize",headers=headers("host"),json={"room_code":code}).json()["url"]=="https://example.invalid/authorized-object"
        assert client.post("/api/rooms/"+code+"/join",headers=headers("viewer"),json={"password":"wrong"}).status_code==403
        for viewer in ["viewer","third"]:
            assert client.post("/api/rooms/"+code+"/join",headers=headers(viewer),json={"password":"test"}).status_code==200
        route="/ws/rooms/"+code
        origin={"Origin":"http://localhost:3000"}
        with client.websocket_connect(route,headers=origin) as h:
            h.send_json({"token":"host"});assert h.receive_json()["type"]=="ROOM"
            with client.websocket_connect(route,headers=origin) as v:
                v.send_json({"token":"viewer"});v.receive_json();h.receive_json()
                with client.websocket_connect(route,headers=origin) as t:
                    t.send_json({"token":"third"})
                    t.receive_json();h.receive_json();v.receive_json()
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
