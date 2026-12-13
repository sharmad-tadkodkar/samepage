from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import room_api as rooms
from app import app
from decision_board import SetPreference, SuggestBudget, apply, snapshot


def test_board_attributes_personal_preference_and_rejects_spoofing(client, state):
    url = "/api/v1/rooms/room-one/board"
    write = {"action": "set_preference", "destination": "Kyoto"}
    assert client.post(url, json=write).status_code == 403
    state["members"]["bob"] = rooms.member("bob", "Bob")
    assert client.post(url, json=write | {"participant_id": "alice"}).status_code == 422
    saved = client.post(url, json=write).json()["board"]["entries"][0]
    assert saved["participant_id"] == "bob" and saved["status"] == "personal"
    assert saved["last_change"]["participant_id"] == "bob"
    app.dependency_overrides[rooms.identity] = lambda: "alice"
    result = client.post(
        url,
        json={
            "action": "correct_preference",
            "entry_id": saved["id"],
            "revision": 1,
            "destination": "Goa",
        },
    )
    assert result.status_code == 403


@pytest.mark.parametrize("budget", [0, -1, 1.5, "60000", True, 10_000_001])
def test_board_rejects_malformed_budget(client, state, budget):
    state["members"]["bob"] = rooms.member("bob", "Bob")
    res = client.post(
        "/api/v1/rooms/room-one/board",
        json={"action": "suggest_budget", "budget_per_person_inr": budget},
    )
    assert res.status_code == 422
    assert "board" not in state


def test_board_budget_confirmation_correction_conflict_and_refresh(client, state):
    state["members"]["bob"] = rooms.member("bob", "Bob")
    url = "/api/v1/rooms/room-one"
    suggested = client.post(
        url + "/board",
        json={"action": "suggest_budget", "budget_per_person_inr": 60000},
    ).json()["board"]
    budget = suggested["entries"][0]
    assert budget["status"] == "pending"
    draft = client.post(
        url + "/board",
        json={
            "action": "add_proposal",
            "title": "Kyoto weekend",
            "cost_per_person_inr": 70000,
        },
    ).json()["board"]
    assert draft["conflicts"] == []
    confirm = {"action": "confirm_budget", "entry_id": budget["id"], "revision": 1}
    assert client.post(url + "/board", json=confirm).status_code == 403
    app.dependency_overrides[rooms.identity] = lambda: "alice"
    confirmed = client.post(url + "/board", json=confirm).json()["board"]
    assert confirmed["entries"][0]["status"] == "confirmed"
    assert confirmed["conflicts"][0]["over_by_inr"] == 10000
    correction = {
        "action": "correct_budget",
        "entry_id": budget["id"],
        "revision": 2,
        "budget_per_person_inr": 55000,
    }
    corrected = client.post(url + "/board", json=correction).json()["board"]
    assert corrected["entries"][0]["revision"] == 3
    assert corrected["entries"][0]["last_change"]["participant_id"] == "alice"
    assert corrected["conflicts"][0]["over_by_inr"] == 15000
    assert client.post(url + "/board", json=correction).status_code == 409
    assert client.get(url).json()["board"] == corrected
    app.dependency_overrides[rooms.identity] = lambda: "bob"
    assert (
        client.post(url + "/board", json=correction | {"revision": 3}).status_code
        == 403
    )


def test_voice_board_checks_consent_and_generation_and_saves_provenance(state):
    for consent, active in [(False, True), (True, False)]:
        state["members"]["alice"]["consent"] = consent
        with pytest.raises(HTTPException) as failure:
            apply(
                state,
                "alice",
                SetPreference(destination="Kyoto"),
                turn_id="turn-1",
                turn_active=lambda active=active: active,
            )
        assert failure.value.status_code == 403
        assert "board" not in state
    apply(
        state,
        "alice",
        SetPreference(destination="Kyoto"),
        turn_id="turn-1",
        turn_active=lambda: True,
    )
    apply(
        state,
        "alice",
        SuggestBudget(budget_per_person_inr=60000),
        turn_id="turn-2",
        turn_active=lambda: True,
    )
    preference, budget = snapshot(state["board"])["entries"]
    assert (
        preference["last_change"]["turn_id"] == "turn-1"
        and preference["status"] == "personal"
    )
    assert (
        budget["last_change"]["turn_id"] == "turn-2" and budget["status"] == "pending"
    )


def test_each_person_ranks_up_to_three_places(client, state):
    state["members"]["bob"] = rooms.member("bob", "Bob")
    url = "/api/v1/rooms/room-one/board"

    def post(body, status=200):
        response = client.post(url, json=body)
        assert response.status_code == status, response.text
        return response.json()

    def places():
        entries = post({"action": "set_preference", "destination": "Goa"})["board"]
        mine = [e for e in entries["entries"] if e["kind"] == "preference"]
        return [
            (e["destination"], e["rank"]) for e in sorted(mine, key=lambda e: e["rank"])
        ]

    for place in ("Goa", "Kerala", "Manali"):
        post({"action": "set_preference", "destination": place})
    assert places() == [("Goa", 1), ("Kerala", 2), ("Manali", 3)]
    assert places() == [("Goa", 1), ("Kerala", 2), ("Manali", 3)]  # repeat: no change
    post({"action": "set_preference", "destination": "Ooty"}, 409)  # a fourth

    entries = post({"action": "set_preference", "destination": "goa"})["board"][
        "entries"
    ]
    ids = {e["destination"]: e for e in entries}
    manali = ids["Manali"]
    post(
        {
            "action": "withdraw",
            "entry_id": ids["Kerala"]["id"],
            "revision": ids["Kerala"]["revision"],
        }
    )
    assert places() == [("Goa", 1), ("Manali", 2)]  # the gap closes
    post({"action": "set_preference", "destination": "Kerala", "rank": 1})
    assert places() == [("Kerala", 1), ("Goa", 2), ("Manali", 3)]

    entries = post({"action": "set_preference", "destination": "Goa"})["board"][
        "entries"
    ]
    order = [e["id"] for e in sorted(entries, key=lambda e: -e["rank"])]
    post({"action": "rank_preferences", "ids": order})
    assert places() == [("Manali", 1), ("Goa", 2), ("Kerala", 3)]
    post({"action": "rank_preferences", "ids": order[:2]}, 409)  # must list them all
    assert manali["id"] in order


def test_budget_ranges_are_ordered_and_flag_proposals_over_the_top(client, state):
    state["members"]["bob"] = rooms.member("bob", "Bob")
    state["owner"] = "bob"  # the client acts as Bob; the owner confirms budgets
    url = "/api/v1/rooms/room-one/board"
    bad = {
        "action": "suggest_budget",
        "budget_per_person_inr": 60000,
        "max_per_person_inr": 40000,
    }
    assert client.post(url, json=bad).status_code == 422
    budget = client.post(
        url, json=bad | {"budget_per_person_inr": 40000, "max_per_person_inr": 60000}
    ).json()["board"]["entries"][0]
    assert (budget["budget_per_person_inr"], budget["max_per_person_inr"]) == (
        40000,
        60000,
    )
    confirm = {
        "action": "confirm_budget",
        "entry_id": budget["id"],
        "revision": budget["revision"],
    }
    client.post(url, json=confirm)
    for title, cost in (("Inside the range", 55000), ("Over the top", 65000)):
        board = client.post(
            url,
            json={
                "action": "add_proposal",
                "title": title,
                "cost_per_person_inr": cost,
            },
        ).json()["board"]
    assert [c["over_by_inr"] for c in board["conflicts"]] == [5000]


def test_nonmember_cannot_read_write_or_subscribe(client):
    assert client.get("/api/v1/rooms/room-one").status_code == 403
    assert client.get("/api/v1/rooms/room-one/events").status_code == 403
    assert (
        client.post(
            "/api/v1/rooms/room-one/consent", json={"consent": True}
        ).status_code
        == 403
    )
    assert client.post("/api/v1/rooms/room-one/leave").status_code == 403


def test_invitation_required_and_never_leaked(client):
    assert (
        client.post("/api/v1/rooms/room-one/join", json={"name": "Bob"}).status_code
        == 403
    )
    response = client.post(
        "/api/v1/rooms/room-one/join", json={"name": "Bob", "invite": "private-invite"}
    )
    assert response.status_code == 200
    assert "invite" not in response.text
    assert len(response.json()["members"]) == 2


def test_repeat_join_does_not_duplicate_or_reset_consent(client, state):
    client.post(
        "/api/v1/rooms/room-one/join", json={"name": "Bob", "invite": "private-invite"}
    )
    client.post("/api/v1/rooms/room-one/consent", json={"consent": True})
    for _ in range(3):
        assert (
            client.post("/api/v1/rooms/room-one/join", json={"name": "Bob"}).status_code
            == 200
        )
    assert len(state["members"]) == 2 and state["members"]["bob"]["consent"]
    assert not state["members"]["alice"]["consent"]


def test_leave_preserves_membership_and_clears_consent(client, state):
    client.post(
        "/api/v1/rooms/room-one/join", json={"name": "Bob", "invite": "private-invite"}
    )
    client.post("/api/v1/rooms/room-one/consent", json={"consent": True})
    assert client.post("/api/v1/rooms/room-one/leave").status_code == 200
    assert (
        not state["members"]["bob"]["active"] and not state["members"]["bob"]["consent"]
    )
    assert client.get("/api/v1/rooms/room-one").status_code == 403
    assert (
        client.post("/api/v1/rooms/room-one/join", json={"name": "Bob"}).status_code
        == 200
    )


def test_forged_identity_fields_rejected(client):
    assert (
        client.post(
            "/api/v1/rooms/room-one/join",
            json={"name": "Bob", "invite": "private-invite", "uid": "alice"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/rooms/room-one/consent", json={"consent": True, "uid": "alice"}
        ).status_code
        == 422
    )


def test_identity_verifies_token_and_revocation(monkeypatch):
    monkeypatch.setattr(rooms, "firebase_app", lambda: None)

    def verify(token, **kwargs):
        assert token == "signed-token" and kwargs["check_revoked"]
        return {"uid": "trusted-uid"}

    monkeypatch.setattr(rooms.auth, "verify_id_token", verify)
    assert rooms.identity("Bearer signed-token") == "trusted-uid"
    with pytest.raises(HTTPException):
        rooms.identity("alice")


def test_invalid_signed_token_is_unauthorized(monkeypatch):
    monkeypatch.setattr(rooms, "firebase_app", lambda: None)

    def reject(*args, **kwargs):
        raise ValueError("synthetic-secret")

    monkeypatch.setattr(rooms.auth, "verify_id_token", reject)
    with pytest.raises(HTTPException) as error:
        rooms.identity("Bearer forged")
    assert (
        error.value.status_code == 401 and "synthetic-secret" not in error.value.detail
    )


def test_presence_expiry_does_not_delete_member(state):
    state["members"]["alice"]["last_seen"] = 0
    snapshot = rooms.public("room-one", state)
    assert len(snapshot["members"]) == 1
    assert not snapshot["members"][0]["online"] and snapshot["members"][0]["active"]


@pytest.fixture
def livekit_env(monkeypatch):
    monkeypatch.setenv("LIVEKIT_URL", "wss://example.test")
    monkeypatch.setenv("LIVEKIT_API_KEY", "synthetic-key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "synthetic-secret-with-32-characters")
    for name in ["GEMINI_PROVIDER", "GOOGLE_API_KEY", "GEMINI_LIVE_MODEL"]:
        monkeypatch.delenv(name, raising=False)


def test_voice_token_requires_active_membership(client, state, livekit_env):
    assert client.post("/api/v1/rooms/room-one/voice", json={}).status_code == 403
    client.post(
        "/api/v1/rooms/room-one/join", json={"name": "Bob", "invite": "private-invite"}
    )
    assert client.post("/api/v1/rooms/room-one/voice", json={}).status_code == 200
    client.post("/api/v1/rooms/room-one/leave")
    assert client.post("/api/v1/rooms/room-one/voice", json={}).status_code == 403


def test_voice_grants_use_verified_uid_and_microphone_only(client, livekit_env):
    import jwt

    client.post(
        "/api/v1/rooms/room-one/join", json={"name": "Bob", "invite": "private-invite"}
    )
    response = client.post("/api/v1/rooms/room-one/voice", json={})
    assert response.headers["cache-control"] == "no-store"
    claims = jwt.decode(
        response.json()["token"],
        "synthetic-secret-with-32-characters",
        algorithms=["HS256"],
        issuer="synthetic-key",
    )
    assert claims["sub"] == "bob" and claims["exp"] - claims["nbf"] == 300
    grants = claims["video"]
    assert grants["room"] == "samepage:room-one" and grants["roomJoin"]
    assert grants["canPublish"] and grants["canSubscribe"]
    assert grants["canPublishSources"] == ["microphone"]
    assert grants["canPublishData"] and not grants["canUpdateOwnMetadata"]
    assert not grants.get("roomAdmin") and not grants.get("roomRecord")
    assert not claims.get("roomConfig")  # no agent dispatch
    assert (
        client.post(
            "/api/v1/rooms/room-one/voice", json={"uid": "alice", "room": "another"}
        ).status_code
        == 422
    )


def test_voice_does_not_authorize_other_room(client, monkeypatch, livekit_env):
    monkeypatch.setattr(
        rooms,
        "ref",
        lambda _: SimpleNamespace(
            get=lambda **kw: SimpleNamespace(
                to_dict=lambda: {"members": {"other": rooms.member("other", "Other")}}
            )
        ),
    )
    assert client.post("/api/v1/rooms/another-room/voice", json={}).status_code == 403


def test_voice_configuration_failure_does_not_disclose_secret(
    client, monkeypatch, livekit_env
):
    client.post(
        "/api/v1/rooms/room-one/join", json={"name": "Bob", "invite": "private-invite"}
    )
    monkeypatch.delenv("LIVEKIT_URL")
    response = client.post("/api/v1/rooms/room-one/voice", json={})
    assert response.status_code == 503 and "LIVEKIT_URL" in response.text
    assert "synthetic-secret" not in response.text


def test_voice_requires_authentication():
    with TestClient(app) as client:
        assert client.post("/api/v1/rooms/room-one/voice", json={}).status_code == 401
