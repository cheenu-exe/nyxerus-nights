import math

def position(state, at, duration):
    elapsed = max(0.0, at - state.server_timestamp)
    movement = elapsed * state.playback_rate if state.playback_status == "playing" else 0.0
    return min(duration, max(0.0, state.playback_position + movement))

def transition(state, event, at, duration, target=None):
    if event not in {"PLAY", "PAUSE", "SEEK", "ENDED"}:
        raise ValueError("Unsupported event")
    current = position(state, at, duration)
    if event == "SEEK":
        if not isinstance(target, (int,float)) or isinstance(target,bool) or not math.isfinite(target):
            raise ValueError("Invalid seek position")
        current = max(0.0, min(float(target), duration))
    if event == "PLAY":
        state.playback_status = "playing"
        if current >= duration:
            current = 0.0
    elif event in {"PAUSE", "ENDED"}:
        state.playback_status = "paused"
        if event == "ENDED":
            current = duration
    state.playback_position = current
    state.server_timestamp = at
    state.revision += 1
    return state

def snapshot(state):
    return {"position": state.playback_position, "status": state.playback_status,
            "rate": state.playback_rate, "revision": state.revision, "timestamp": state.server_timestamp}
