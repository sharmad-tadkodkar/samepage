"""Pip eval on live Vertex: tool choice, answer form and think time.

Room tools are stubbed, so nothing is written and look_up returns a canned answer;
only the orchestrator's own model calls (and real Maps MCP calls) are measured.

    .venv/bin/python -m scripts.eval_pip --repeat 3
"""

import argparse
import asyncio
import json
import os
import re
import statistics
import time
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

import memory  # noqa: E402
import orchestrator  # noqa: E402
import pip_agent  # noqa: E402
import usage  # noqa: E402

CASES = Path(__file__).parent.parent / "evals" / "pip_cases.json"
PEOPLE = {"Asha": "u1", "Ravi": "u2", "Meera": "u3"}  # Asha hosts
WRITES = [
    "record_preference",
    "propose_budget",
    "start_research",
    "draft_vendor_enquiry",
]
DEFAULT = {
    "record_preference": {"status": "personal"},
    "propose_budget": {"status": "pending"},
    "start_research": {"status": "queued", "note": "Results appear on the Plan page."},
    "draft_vendor_enquiry": {
        "status": "drafted",
        "note": "Members approve it on the Plan page; only the host can send.",
    },
    "look_up": {
        "answer": "Typically 25 to 32 C and dry; a train takes about 4 to 5 hours; "
        "houseboats cost about INR 8,000 to 15,000 a night.",
        "evidence": "Web estimate; may be out of date",
        "sources": [],
    },
}
LANES: list[int] = []  # prompt tokens of every model lane


def room(case: dict) -> dict:
    entries = []
    for e in case.get("board", []):
        if "pref" in e:
            who, place, rank = e["pref"]
            entries.append(
                {
                    "kind": "preference",
                    "participant_id": PEOPLE[who],
                    "destination": place,
                    "rank": rank,
                    "status": "personal",
                }
            )
        else:
            who, low, top, status = e["budget"]
            entries.append(
                {
                    "kind": "constraint",
                    "participant_id": PEOPLE[who],
                    "budget_per_person_inr": low,
                    "max_per_person_inr": top,
                    "status": status,
                }
            )
    proposal = None
    if case.get("proposal"):
        proposal = {
            "options": [{"id": "goa-beach", "name": "Goa beach stay"}],
            "selected": "goa-beach",
            "status": case["proposal"],
            "voters": list(PEOPLE.values()),
            "votes": {u: "approve" for u in PEOPLE.values()}
            if case["proposal"] == "approved"
            else {"u1": "approve"},
        }
    return {
        "title": "Weekend trip",
        "agenda": "Pick a destination and a budget for a long weekend.",
        "owner": "u1",
        "members": [{"id": u, "name": n, "active": True} for n, u in PEOPLE.items()],
        "board": {"entries": entries},
        "plan": {"proposal": proposal},
        "notes": {"summary": ""},
    }


def context(case: dict, now: float) -> tuple[str, dict]:
    said = case.get("lines", [])
    recent = [
        {
            "id": f"l{n}",
            "name": who,
            "kind": "pip" if who == "Pip" else "line",
            "text": text,
            "at": now - 20 * (len(said) - n),
        }
        for n, (who, text) in enumerate(said)
    ]
    return memory.build_context(room(case), recent, set(PEOPLE.values()), now)


def matches(want: dict, calls: list[tuple[str, dict]]) -> bool:
    def same(key, value, args):
        got = args.get(key)
        if value == "*":
            return bool(got)
        if isinstance(value, str):
            return value.casefold() in str(got or "").casefold()
        return got == value

    return any(
        name == want["name"] and all(same(k, v, args) for k, v in want["args"].items())
        for name, args in calls
    )


def score(case: dict, calls, spoken: str) -> list[str]:
    """Reasons the run failed; empty when it passed."""
    failed = [
        f"missing {w['name']} {w['args']}"
        for w in case.get("expect", [])
        if not matches(w, calls)
    ]
    forbid = [
        n for f in case.get("forbid", []) for n in (WRITES if f == "writes" else [f])
    ]
    failed += [f"called {n}" for n, _ in calls if n in forbid]
    if "pass" in case and spoken.upper().startswith("PASS") != case["pass"]:
        failed.append("PASS expected" if case["pass"] else "stayed silent")
    if case.get("says") and not any(w in spoken.casefold() for w in case["says"]):
        failed.append(f"never says any of {case['says']}")
    if len(hindi(spoken)) >= 2 and not hindi(case["question"]) and case["question"]:
        failed.append("Hinglish reply to English")
    return failed


HINDI = {"hai", "kar", "hoon", "maine", "aapki", "nahi", "ko", "meri", "mera", "mein"}


def hindi(text: str) -> set[str]:
    return HINDI & set(re.findall(r"[a-z]+", text.casefold()))


def form(spoken: str) -> bool:
    sentences = [s for s in re.split(r"(?<=[.!?])\s+", spoken.strip()) if s]
    return (
        bool(spoken) and len(sentences) <= 3 and not re.search(r"[*#]|\n\s*-", spoken)
    )


async def once(pip, case: dict) -> dict:
    calls: list[tuple[str, dict]] = []

    def tool(name, args, uid, answer_id):
        calls.append((name, args))
        return case.get("results", {}).get(name) or DEFAULT[name]

    def maps(tool, args, tool_context):  # real MCP calls, recorded here
        if tool.name in orchestrator.MAPS_TOOLS:
            calls.append((tool.name, args))

    pip.tool = tool
    for runner in pip.runners.values():
        runner.agent.before_tool_callback = maps
    asker = case["asker"]
    uid = PEOPLE.get(asker, "")
    text, labels = context(case, time.time())
    started = time.monotonic()
    reply = await pip.think(uid, asker, case["question"], text, "a" * 32)
    ms = round((time.monotonic() - started) * 1000)
    spoken, _ = memory.split_cites(reply, labels)
    return {
        "case": case["id"],
        "ms": ms,
        "calls": calls,
        "spoken": spoken,
        "failed": score(case, calls, spoken),
        "form": form(spoken),
    }


def pct(values: list[int], q: float) -> int:
    values = sorted(values)
    return values[min(len(values) - 1, round(q * (len(values) - 1)))]


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeat", type=int, default=3)
    parser.add_argument("--case", nargs="*", help="only these case ids")
    parser.add_argument("--out", help="write every run as JSON here")
    args = parser.parse_args()
    cases = [
        c
        for c in json.loads(CASES.read_text())
        if (not args.case or c["id"] in args.case)
        # Maps cases call the real MCP server, so they need MAPS_API_KEY.
        and (c.get("needs") != "maps" or os.getenv("MAPS_API_KEY"))
    ]

    def meter(source, response):  # count lanes and prompt size
        meta = getattr(response, "usage_metadata", None)
        LANES.append((meta.prompt_token_count or 0) if meta else 0)

    usage.gemini = meter
    pip = pip_agent.Pip("eval", None, lambda: ("", {}), None, None)
    runs = []
    for _ in range(args.repeat):
        for case in cases:
            run = await once(pip, case)
            runs.append(run)
            mark = "ok " if not run["failed"] else "FAIL"
            print(
                f"{mark} {case['id']:24} {run['ms']:6} ms  {'; '.join(run['failed'])}",
                flush=True,
            )
    await asyncio.sleep(1)  # let cancelled hedge lanes settle before counting
    ms = [r["ms"] for r in runs]
    print("\npass     form     p50 ms  p95 ms  lanes/answer  prompt tokens/lane")
    print(
        f"{sum(not r['failed'] for r in runs):3}/{len(runs):<4}"
        f" {sum(r['form'] for r in runs):3}/{len(runs):<4}"
        f" {statistics.median(ms):7.0f} {pct(ms, 0.95):7}"
        f" {len(LANES) / len(runs):12.2f}"
        f" {statistics.mean(LANES) if LANES else 0:12.0f}"
    )
    if args.out:
        Path(args.out).write_text(json.dumps(runs, indent=1))


if __name__ == "__main__":
    asyncio.run(main())
