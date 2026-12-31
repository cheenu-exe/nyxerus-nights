from types import SimpleNamespace
import pytest
from app.sync import position, transition, snapshot

def state():
    return SimpleNamespace(playback_position=10,playback_status="playing",playback_rate=1,revision=0,server_timestamp=100)

def test_clock_and_pause():
    s=state()
    assert position(s,105,100)==15
    transition(s,"PAUSE",105,100)
    assert position(s,120,100)==15
    assert snapshot(s)["revision"]==1

def test_seek_and_play():
    s=state()
    transition(s,"SEEK",110,100,25)
    assert position(s,112,100)==27
    transition(s,"ENDED",120,100)
    transition(s,"PLAY",125,100)
    assert position(s,126,100)==1

def test_invalid_seek():
    with pytest.raises(ValueError):
        transition(state(),"SEEK",110,100,float("nan"))

def test_three_viewers_timestamp():
    s=state()
    transition(s,"PLAY",105,100)
    assert [position(s,106,100) for _ in range(3)]==[16,16,16]
