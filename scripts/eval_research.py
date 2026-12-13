"""Research eval on live Vertex for the ADK research workflow.

Failures, options within budget, coverage of the requested places, grounded
sources and seconds per run.

    .venv/bin/python -m scripts.eval_research --repeat 3
"""

import argparse
import statistics
import time

from dotenv import load_dotenv

load_dotenv()

import orchestrator  # noqa: E402

CASES = [
    (45000, ["Goa", "Jaipur", "Kerala"]),
    (30000, ["Rishikesh"]),
    (120000, ["Bali", "Kyoto"]),
    (60000, []),
]


def once(budget: int, places: list[str]) -> dict:
    started = time.monotonic()
    try:
        found = orchestrator.research(budget, places)
    except Exception as exc:  # noqa: BLE001 - a failure is a result here
        return {
            "ok": False,
            "s": time.monotonic() - started,
            "error": type(exc).__name__,
        }
    got = found["candidates"]
    covered = [
        p
        for p in places
        if any(p.casefold() in c["destination"].casefold() for c in got)
    ]
    return {
        "ok": True,
        "s": time.monotonic() - started,
        "options": len(got),
        "within": sum(c["cost_per_person_inr"] <= budget for c in got),
        "coverage": len(covered) / len(places) if places else 1.0,
        "sources": len(found["sources"]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeat", type=int, default=3)
    args = parser.parse_args()
    runs = []
    for _ in range(args.repeat):
        for budget, places in CASES:
            runs.append(once(budget, places))
            print(f"{budget:>6} {','.join(places) or '-':22} {runs[-1]}", flush=True)
    ok = [r for r in runs if r["ok"]]
    secs = sorted(r["s"] for r in runs)
    means = [
        statistics.mean(r[k] for r in ok) if ok else 0
        for k in ("options", "within", "coverage", "sources")
    ]
    p95 = secs[min(len(secs) - 1, round(0.95 * (len(secs) - 1)))]
    print("\nok     options  within  coverage  sources  p50 s  p95 s")
    print(
        f"{len(ok):2}/{len(runs):<3} {means[0]:7.1f} {means[1]:7.1f} {means[2]:9.2f}"
        f" {means[3]:8.1f} {statistics.median(secs):6.1f} {p95:6.1f}"
    )


if __name__ == "__main__":
    main()
