from datetime import UTC, datetime

import jwt
import pytest
from fastapi.testclient import TestClient

from app import app


@pytest.fixture
def client():
    # All requests and WebSockets share the application's event loop.
    with TestClient(app) as test_client:
        yield test_client


def start_room(client):
    code = client.post("/api/rooms").json()["code"]
    path = f"/api/rooms/{code}"
    alice = client.post(f"{path}/join", json={"name": "Alice"}).json()
    bob = client.post(f"{path}/join", json={"name": "Bob"}).json()
    return path, alice, bob


def auth(person):
    return {"Authorization": person["session"]}


def proposal(version, covered=False):
    return {
        "version": version,
        "venue": "Orchard Hall",
        "budget": 2500000,
        "covered": covered,
    }


def test_revision_invalidates_approvals_and_broadcasts_to_both(client):
    path, alice, bob = start_room(client)
    with (
        client.websocket_connect(f"{path}/state") as left,
        client.websocket_connect(f"{path}/state") as right,
    ):
        left.send_json({"session": alice["session"]})
        right.send_json({"session": bob["session"]})
        assert (
            len(left.receive_json()["people"])
            == len(right.receive_json()["people"])
            == 2
        )
        assert (
            client.post(
                f"{path}/proposal", headers=auth(alice), json=proposal(0)
            ).status_code
            == 200
        )
        assert left.receive_json() == right.receive_json()
        first = client.post(
            f"{path}/approve", headers=auth(alice), json={"version": 1}
        ).json()
        assert not first["confirmed"]
        assert left.receive_json() == right.receive_json() == first
        revised = client.post(
            f"{path}/proposal", headers=auth(bob), json=proposal(1, True)
        ).json()
        assert revised["version"] == 2 and revised["approvals"] == []
        assert left.receive_json() == right.receive_json() == revised
        assert (
            client.post(
                f"{path}/approve", headers=auth(alice), json={"version": 1}
            ).status_code
            == 409
        )
        assert (
            client.post(
                f"{path}/proposal", headers=auth(alice), json=proposal(1)
            ).status_code
            == 409
        )
        client.post(f"{path}/approve", headers=auth(alice), json={"version": 2})
        assert left.receive_json() == right.receive_json()
        repeat = client.post(
            f"{path}/approve", headers=auth(alice), json={"version": 2}
        ).json()
        assert not repeat["confirmed"]
        assert left.receive_json() == right.receive_json()
        confirmed = client.post(
            f"{path}/approve", headers=auth(bob), json={"version": 2}
        ).json()
        assert confirmed["confirmed"]
        assert left.receive_json() == right.receive_json() == confirmed


def test_room_limit_and_session_validation(client):
    path, alice, _ = start_room(client)
    assert client.post(f"{path}/join", json={"name": "Third"}).status_code == 409
    assert (
        client.post(f"{path}/join", headers=auth(alice), json={"name": "Alice"}).json()[
            "id"
        ]
        == alice["id"]
    )
    assert client.post(f"{path}/proposal", json=proposal(0)).status_code == 401


def test_voice_token_is_room_and_microphone_scoped(monkeypatch, client):
    key = "test-key"
    secret = "test-secret-with-enough-length-for-HS256"
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.com")
    monkeypatch.setenv("LIVEKIT_API_KEY", key)
    monkeypatch.setenv("LIVEKIT_API_SECRET", secret)
    path, alice, _ = start_room(client)
    assert client.post(f"{path}/voice").status_code == 401
    answer = client.post(f"{path}/voice", headers=auth(alice)).json()
    claims = jwt.decode(answer["token"], secret, algorithms=["HS256"], issuer=key)
    assert answer["url"] == "wss://example.com"
    assert claims["sub"] == alice["id"]
    assert claims["exp"] - datetime.now(UTC).timestamp() <= 301
    assert claims["video"]["room"] == path.split("/")[-1]
    assert claims["video"]["canPublishSources"] == ["microphone"]
    assert claims["video"]["canPublishData"] is False
