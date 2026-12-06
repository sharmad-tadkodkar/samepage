import hashlib
from copy import deepcopy
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import room_api as rooms
from app import app


@pytest.fixture
def state(monkeypatch):
    data = {
        "owner": "alice",
        "template": "travel",
        "revision": 1,
        "invite_hash": hashlib.sha256(b"private-invite").hexdigest(),
        "members": {"alice": rooms.member("alice", "Alice", "owner")},
    }

    class Doc:
        id = "room-one"

        def get(self, **kwargs):
            return SimpleNamespace(to_dict=lambda: deepcopy(data))

    doc = Doc()

    class Tx:
        def set(self, document, value):
            data.clear()
            data.update(value)

    monkeypatch.setattr(rooms, "ref", lambda _: doc)
    monkeypatch.setattr(
        rooms,
        "mutate",
        lambda room, uid, action, body=None, **turn: rooms.change(
            Tx(), doc, uid, action, body, **turn
        ),
    )
    monkeypatch.setattr(
        rooms, "system_mutate", lambda room, fn: rooms.system_change(Tx(), doc, fn)
    )
    yield data


@pytest.fixture
def client(state):
    app.dependency_overrides[rooms.identity] = lambda: "bob"
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
