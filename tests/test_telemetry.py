import json
import logging

import planning
import telemetry


def test_events_are_one_json_line_with_top_level_fields(caplog):
    logger = logging.getLogger("samepage.test")
    with caplog.at_level(logging.INFO):
        telemetry.event(
            logger, "research_job", room_id="r1", status="stale", seconds=1.5
        )
    line = json.loads(telemetry.JsonFormatter().format(caplog.records[0]))
    assert line == {
        "severity": "INFO",
        "message": "research_job",
        "logger": "samepage.test",
        "event": "research_job",
        "room_id": "r1",
        "status": "stale",
        "seconds": 1.5,
    }


def test_research_job_event_reports_stale_results(caplog, monkeypatch):
    data = {"members": {}, "owner": "alice"}
    plan = planning.plan_state(data)
    plan["jobs"].append(
        {
            "id": "job1",
            "intent_version": 1,
            "budget_per_person_inr": 40000,
            "destinations": [],
            "status": "queued",
            "deadline": 1e12,
        }
    )

    def transact(_room_id, fn):
        if plan["jobs"][0]["status"] == "running":
            plan["intent_version"] += 1  # requirements change while it runs
        return fn(data)

    monkeypatch.setattr(planning.integrations, "research_enabled", lambda: False)
    with caplog.at_level(logging.INFO):
        planning.run("r1", "job1", transact, 0)
    event = next(r for r in caplog.records if getattr(r, "event", "") == "research_job")
    assert (event.status, event.source, event.room_id) == ("stale", "sample", "r1")
    assert plan["proposal"] is None
