import hashlib
from copy import deepcopy
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import integrations
import room_api as rooms
from app import app


@pytest.fixture
def screened(monkeypatch):
    """MOCK scanner: records screened text and passes it; tests replace it to
    simulate a block or an outage. Research uses the sample inventory."""
    texts: list[str] = []
    monkeypatch.setattr(integrations, "screen", lambda text, **kw: texts.append(text))
    monkeypatch.setattr(integrations, "research_enabled", lambda: False)
    return texts


@pytest.fixture
def state(monkeypatch, screened):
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
        rooms, "transact", lambda fn, room, *args, **kw: fn(Tx(), doc, *args, **kw)
    )
    yield data


@pytest.fixture
def client(state):
    app.dependency_overrides[rooms.identity] = lambda: "bob"
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
