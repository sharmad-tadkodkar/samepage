import json

import pytest
from pydantic import ValidationError

import memory
import planning
import private
import room_api as rooms
from app import app

URL = "/api/v1/rooms/room-one/checkin"


@pytest.fixture
def chat(client, state, monkeypatch):
    """Alice and Bob; Pip's model turn is replaced by a scripted one."""
    state["members"]["bob"] = rooms.member("bob", "Bob")
    script: list = []
    monkeypatch.setattr(private, "think", lambda name, history, text: script.pop(0))

    def call(uid, method, path="", body=None):
        app.dependency_overrides[rooms.identity] = lambda: uid
        return client.request(method, URL + path, json=body)

    def say(uid, text, reply, notes):
        script.append((reply, notes))
        response = call(uid, "POST", "/messages", {"text": text})
        assert response.status_code == 200, response.text
        return response.json()

    def save(uid, item_id, share=None):
        body = {"save": True} | ({"share": share} if share else {})
        response = call(uid, "POST", f"/items/{item_id}", body)
        assert response.status_code == 200, response.text
        return response.json()

    return call, say, save


CEILING = {
    "kind": "budget_ceiling_inr",
    "text": "Budget ceiling",
    "budget_ceiling_inr": 30000,
    "share": "private",
}
VEG = {"kind": "non_negotiable", "text": "Needs vegetarian food", "share": "anonymous"}


def test_notes_are_pending_until_saved_and_stay_private(chat, state, screened):
    call, say, save = chat
    mine = say(
        "alice",
        "Honestly I can do 30k max, and I'm vegetarian",
        "Noted.",
        [CEILING, VEG],
    )
    assert (
        "Honestly I can do 30k max, and I'm vegetarian" in screened
    )  # member input is screened
    assert [i["status"] for i in mine["items"]] == ["pending", "pending"]
    assert state["private_summary"]["checked_in"] == 0  # nothing counts until saved

    for item in mine["items"]:
        save("alice", item["id"])
    others = call("bob", "GET").json()
    assert others["items"] == [] and others["turns"] == []

    # Nothing private reaches any room snapshot, even the owner's own.
    for viewer in ("alice", "bob", None):
        snapshot = json.dumps(rooms.public("room-one", state, viewer))
        assert "30000" not in snapshot and "30k" not in snapshot
        assert "vegetarian" not in snapshot  # hidden while fewer than 2 checked in
    assert rooms.public("room-one", state)["private_checkins"]["checked_in"] == 1


def test_group_sees_unnamed_counts_once_two_check_in(chat, state):
    call, say, save = chat
    for uid, ceiling in (("alice", 30000), ("bob", 60000)):
        mine = say(
            uid, "My limit", "Thanks.", [CEILING | {"budget_ceiling_inr": ceiling}]
        )
        save(uid, mine["items"][0]["id"])
    mine = say("alice", "And veg food", "Got it.", [VEG])
    save("alice", mine["items"][-1]["id"])
    state["plan"] = planning.plan_state({}) | {
        "proposal": {
            "options": [
                {"id": "goa", "cost_per_person_inr": 32000},
                {"id": "kerala", "cost_per_person_inr": 65000},
            ],
            "excluded": [],
        }
    }
    view = rooms.public("room-one", state, "bob")["private_checkins"]
    assert view == {
        "checked_in": 2,
        "requirements": ["Needs vegetarian food"],
        "over_limit": {"goa": 1, "kerala": 2},
    }
    snapshot = json.dumps(rooms.public("room-one", state, "bob"))
    assert "30000" not in snapshot and "alice" not in json.dumps(view)

    # A newer ceiling replaces the old one; leaving drops you from the aggregate.
    mine = say(
        "alice", "Actually 70k", "Okay.", [CEILING | {"budget_ceiling_inr": 70000}]
    )
    save("alice", mine["items"][-1]["id"])
    assert state["private_summary"]["ceilings"] == [60000, 70000]
    assert call("alice", "DELETE").status_code == 200
    assert "alice" not in state["private"]
    assert state["private_summary"]["checked_in"] == 1


def test_only_members_and_bad_notes_are_dropped(chat, state):
    call, say, save = chat
    assert call("mallory", "GET").status_code == 403
    assert (
        call("alice", "POST", "/messages", {"text": "x", "uid": "bob"}).status_code
        == 422
    )
    with pytest.raises(ValidationError):
        private.Note.model_validate({"kind": "budget_ceiling_inr", "text": "limit"})
    mine = say("alice", "hi", "Hello!", [])
    assert call("bob", "POST", f"/items/{'0' * 32}", {"save": True}).status_code == 404
    assert mine["turns"][-1] == {
        "role": "model",
        "text": "Hello!",
        "at": mine["turns"][-1]["at"],
    }


def test_pip_room_context_never_reads_private_notes(chat, state):
    call, say, save = chat
    mine = say(
        "alice",
        "secret",
        "Ok.",
        [VEG | {"text": "Afraid of flying", "share": "private"}],
    )
    save("alice", mine["items"][0]["id"])
    room = rooms.public("room-one", state)
    room["board"] = {"entries": []}
    text, _ = memory.build_context(room, [], [], 0.0)
    assert "Afraid of flying" not in text
