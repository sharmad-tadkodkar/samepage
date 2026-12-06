from unittest.mock import Mock

import pytest

import planning
import room_api as rooms
from app import app

URL = "/api/v1/rooms/room-one"


@pytest.fixture
def plan(client, state, monkeypatch):
    """Alice owns the room, Bob is a member; returns helpers acting as either."""
    state["members"]["bob"] = rooms.member("bob", "Bob")
    runner = Mock()
    monkeypatch.setattr(planning, "RUNNER", runner)

    def post(uid, path, body):
        app.dependency_overrides[rooms.identity] = lambda: uid
        return client.post(URL + path, json=body)

    def ok(uid, path, body):
        response = post(uid, path, body)
        assert response.status_code == 200, response.text
        return response.json()

    def confirm_budget(amount):
        board = ok(
            "bob",
            "/board",
            {"action": "suggest_budget", "budget_per_person_inr": amount},
        )
        pending = next(e for e in board["board"]["entries"] if e["status"] == "pending")
        ok(
            "alice",
            "/board",
            {
                "action": "confirm_budget",
                "entry_id": pending["id"],
                "revision": pending["revision"],
            },
        )

    def research():
        room = ok("alice", "/plan", {"action": "start_research"})
        return room["plan"]["active_job"]["id"]

    def run(job_id):
        planning.run("room-one", job_id, rooms.system_mutate, 0)
        return rooms.public("room-one", state)["plan"]

    return post, ok, confirm_budget, research, run, runner


def test_budget_correction_marks_running_job_stale_and_keeps_preferences(plan, state):
    post, ok, confirm_budget, research, run, runner = plan
    ok("alice", "/board", {"action": "set_preference", "destination": "Goa"})
    assert post("alice", "/plan", {"action": "start_research"}).status_code == 409
    confirm_budget(60000)
    job_id = research()
    runner.submit.assert_called_once()
    assert runner.submit.call_args.args[1:3] == ("room-one", job_id)
    claimed = rooms.system_mutate(
        "room-one", lambda d: planning.claim(d, job_id, 1e12 - 1)
    )
    assert claimed is None  # past its deadline: never runs
    job_id = research()
    job = rooms.system_mutate(
        "room-one", lambda d: planning.claim(d, job_id, planning.time.time())
    )
    assert job["status"] == "running" and job["intent_version"] == 2
    preferences = [e for e in state["board"]["entries"] if e["kind"] == "preference"]

    confirm_budget(45000)  # correction while the 60,000 job runs
    options, excluded = planning.search(60000, ["Goa"])
    rooms.system_mutate(
        "room-one",
        lambda d: planning.commit(d, job_id, options, excluded, planning.time.time()),
    )
    snapshot = rooms.public("room-one", state)["plan"]
    assert snapshot["intent_version"] == 3 and snapshot["proposal"] is None
    assert snapshot["jobs"][0]["status"] == "stale"
    assert [
        e for e in state["board"]["entries"] if e["kind"] == "preference"
    ] == preferences

    snapshot = run(research())
    proposal = snapshot["proposal"]
    assert snapshot["jobs"][0]["status"] == "completed"
    assert (
        proposal["intent_version"] == 3 and proposal["budget_per_person_inr"] == 45000
    )
    assert all(o["cost_per_person_inr"] <= 45000 for o in proposal["options"])
    assert proposal["options"][0]["destination"] == "Goa"  # preference ranks first
    assert all(o["evidence"] == planning.SOURCE for o in proposal["options"])
    assert {o["destination"] for o in proposal["excluded"]} >= {"Udaipur", "Bali"}


def test_late_result_cannot_replace_the_current_proposal(plan, state):
    post, ok, confirm_budget, research, run, runner = plan
    confirm_budget(60000)
    old = research()
    rooms.system_mutate(
        "room-one", lambda d: planning.claim(d, old, planning.time.time())
    )
    confirm_budget(45000)
    current = run(research())["proposal"]
    options, excluded = planning.search(60000, [])
    rooms.system_mutate(
        "room-one",
        lambda d: planning.commit(d, old, options, excluded, planning.time.time()),
    )
    snapshot = rooms.public("room-one", state)["plan"]
    assert snapshot["proposal"] == current
    assert {j["id"]: j["status"] for j in snapshot["jobs"]}[old] == "stale"


def test_unanimous_approval_revision_reset_and_action_preview(plan, state):
    post, ok, confirm_budget, research, run, runner = plan
    confirm_budget(45000)
    proposal = run(research())["proposal"]
    revision = proposal["revision"]
    assert proposal["voters"] == ["alice", "bob"]

    def vote(uid, approve=True, rev=None):
        return post(
            uid,
            "/plan",
            {
                "action": "vote",
                "proposal_revision": rev or revision,
                "approve": approve,
            },
        )

    assert vote("alice").json()["plan"]["proposal"]["status"] == "proposed"
    assert vote("alice").status_code == 200  # repeated vote is idempotent
    prepare = {"action": "prepare_action", "proposal_revision": revision}
    assert post("alice", "/plan", prepare).status_code == 409  # one of two approvals

    other = proposal["options"][1]["id"]
    select = {
        "action": "select_option",
        "proposal_revision": revision,
        "option_id": other,
    }
    assert post("bob", "/plan", select).status_code == 403
    revised = ok("alice", "/plan", select)["plan"]["proposal"]
    assert revised["revision"] == revision + 1 and revised["votes"] == {}
    assert vote("bob").status_code == 409  # stale revision
    revision = revised["revision"]
    vote("alice")
    assert vote("bob").json()["plan"]["proposal"]["status"] == "approved"

    prepare["proposal_revision"] = revision
    assert post("bob", "/plan", prepare).status_code == 403
    action = ok("alice", "/plan", prepare)["plan"]["action"]
    assert ok("alice", "/plan", prepare)["plan"]["action"]["id"] == action["id"]
    assert action["state"] == "awaiting_confirmation"
    assert action["preview"]["destination"] == revised["options"][1]["destination"]
    confirm = {"action": "confirm_action", "action_id": action["id"]}
    assert post("bob", "/plan", confirm).status_code == 403
    assert ok("alice", "/plan", confirm)["plan"]["action"]["state"] == "ready"

    confirm_budget(40000)  # material change invalidates proposal, votes and action
    snapshot = rooms.public("room-one", state)["plan"]
    assert snapshot["proposal"]["status"] == "superseded"
    assert snapshot["action"]["state"] == "superseded"
    assert vote("alice").status_code == 409


def test_rejection_new_members_and_forged_fields(plan, state):
    post, ok, confirm_budget, research, run, runner = plan
    confirm_budget(45000)
    revision = run(research())["proposal"]["revision"]
    state["members"]["carol"] = rooms.member("carol", "Carol")  # joined after freeze
    vote = {"action": "vote", "proposal_revision": revision, "approve": True}
    assert post("carol", "/plan", vote).status_code == 403
    assert post("bob", "/plan", vote | {"uid": "alice"}).status_code == 422
    assert post("bob", "/plan", vote | {"approve": "yes"}).status_code == 422
    rejected = ok("bob", "/plan", vote | {"approve": False})["plan"]["proposal"]
    assert rejected["status"] == "rejected"
    assert post("alice", "/plan", vote).status_code == 409
    assert post("dave", "/plan", vote).status_code == 403  # not a member


def test_repeated_research_and_claims_are_single_runner(plan, state):
    post, ok, confirm_budget, research, run, runner = plan
    confirm_budget(45000)
    first, second = research(), research()
    assert first == second and len(state["plan"]["jobs"]) == 1
    now = planning.time.time()
    assert rooms.system_mutate("room-one", lambda d: planning.claim(d, first, now))
    assert (
        rooms.system_mutate("room-one", lambda d: planning.claim(d, first, now)) is None
    )


def test_voice_plan_requires_current_consent_and_turn(state):
    state["board"] = {}
    for consent, active in [(False, True), (True, False)]:
        state["members"]["alice"]["consent"] = consent
        with pytest.raises(rooms.HTTPException) as failure:
            rooms.change(
                Mock(),
                Mock(get=lambda **_: Mock(to_dict=lambda: state)),
                "alice",
                "plan",
                planning.StartResearch(),
                turn_id="turn",
                turn_active=lambda active=active: active,
            )
        assert failure.value.status_code == 403
