import asyncio
import json
import time

from google.adk.models import BaseLlm, Gemini
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.genai import types

import orchestrator
import pip_agent
from gateway import POLICY


def text(value: str) -> LlmResponse:
    return LlmResponse(
        content=types.Content(role="model", parts=[types.Part(text=value)])
    )


def calls(*pairs) -> LlmResponse:
    return LlmResponse(
        content=types.Content(
            role="model",
            parts=[types.Part.from_function_call(name=n, args=a) for n, a in pairs],
        )
    )


class Scripted(BaseLlm):
    """Replies in order; the last reply repeats."""

    model: str = "gemini-test"
    replies: list = []
    requests: list = []

    async def generate_content_async(self, llm_request, stream=False):
        self.requests.append(llm_request)
        yield self.replies[min(len(self.requests), len(self.replies)) - 1]


def test_hedged_model_returns_the_first_success_and_cancels_the_rest(monkeypatch):
    """Same rules as integrations.hedged: a failure with nothing running starts a
    backup at once; a stall gets one at the next delay; losers are cancelled."""
    started, cancelled = [], []

    async def lane(self, request, stream=False):
        started.append(time.monotonic())
        n = len(started)
        if n == 1:
            raise RuntimeError("504")
        if n == 2:
            try:
                await asyncio.sleep(5)
            except asyncio.CancelledError:
                cancelled.append(n)
                raise
        yield text(f"lane {n}")

    monkeypatch.setattr(Gemini, "generate_content_async", lane)
    model = orchestrator.HedgedGemini(model="gemini-test", delays=(0.05, 0.1))
    request = LlmRequest(
        contents=[types.Content(role="user", parts=[types.Part(text="q")])]
    )

    async def first():
        return [r async for r in model.generate_content_async(request)]

    began = time.monotonic()
    out = asyncio.run(first())
    assert out[0].content.parts[0].text == "lane 3"
    assert time.monotonic() - began < 1
    assert cancelled == [2]
    assert request.contents[0].parts[0].text == "q"  # lanes worked on copies


def test_writes_keep_the_model_order_and_run_as_the_asker():
    seen = []

    def dispatch(name, args, state):
        if args.get("rank") == 1:
            time.sleep(0.05)  # the first write is slower, but must still land first
        seen.append((name, args["destination"], state["uid"], state["answer_id"]))
        return {"status": "personal"}

    llm = Scripted(
        replies=[
            calls(
                ("record_preference", {"destination": "Kerala", "rank": 1}),
                ("record_preference", {"destination": "Udaipur", "rank": 3}),
            ),
            text("Done. [L1]"),
        ],
        requests=[],
    )
    runner = orchestrator.runner(
        "pip", "rules", pip_agent.TOOLS.function_declarations, dispatch, llm=llm
    )
    reply = asyncio.run(
        orchestrator.run(runner, "context", {"uid": "u1", "answer_id": "a" * 32})
    )
    assert reply == "Done. [L1]"
    assert seen == [
        ("record_preference", "Kerala", "u1", "a" * 32),
        ("record_preference", "Udaipur", "u1", "a" * 32),
    ]
    system = llm.requests[0].config.system_instruction
    assert system == "rules"  # as written: no {state} templating, no identity line
    declared = {
        d.name for t in llm.requests[0].config.tools for d in t.function_declarations
    }
    assert declared == {d.name for d in pip_agent.TOOLS.function_declarations}


def test_an_answer_that_keeps_calling_tools_ends_empty():
    llm = Scripted(replies=[calls(("look_up", {"query": "x"}))], requests=[])
    runner = orchestrator.runner(
        "pip_chime",
        "rules",
        pip_agent.READ_ONLY.function_declarations,
        lambda name, args, state: {"answer": "ok", "sources": []},
        llm=llm,
    )
    assert (
        asyncio.run(orchestrator.run(runner, "c", {"uid": "", "answer_id": "b"})) == ""
    )
    assert len(llm.requests) == 4


def test_unasked_points_get_only_read_tools():
    reads = {
        n for n, p in POLICY.items() if p["caller"] == "model" and p["effect"] == "read"
    }
    assert {d.name for d in pip_agent.READ_ONLY.function_declarations} <= reads
    assert reads == orchestrator.READS


def test_research_workflow_returns_grounded_candidates(monkeypatch):
    grounding = types.GroundingMetadata(
        grounding_chunks=[
            types.GroundingChunk(
                web=types.GroundingChunkWeb(uri="https://a.example", title="A")
            ),
            types.GroundingChunk(
                web=types.GroundingChunkWeb(uri="http://plain.example")
            ),
        ],
        search_entry_point=types.SearchEntryPoint(rendered_content="<div>chips</div>"),
    )
    searched = text("Goa beach stay, Goa, 4 nights, INR 32000")
    searched.grounding_metadata = grounding
    llm = Scripted(
        replies=[
            searched,
            text(
                '[{"name": "Goa beach stay", "destination": "Goa", "nights": 4, '
                '"cost_per_person_inr": 32000}]'
            ),
        ],
        requests=[],
    )
    monkeypatch.setenv("GEMINI_RESEARCH_MODEL", "gemini-test")
    monkeypatch.setattr(orchestrator, "model", lambda *a, **k: llm)
    found = orchestrator.research(45000, ["Goa"])
    assert found["candidates"] == [
        {
            "name": "Goa beach stay",
            "destination": "Goa",
            "nights": 4,
            "cost_per_person_inr": 32000,
        }
    ]
    assert found["sources"] == [
        {"title": "A", "uri": "https://a.example"}
    ]  # https only
    assert found["search_entry_point"] == "<div>chips</div>"
    # The extractor sees the searcher's reply, not the original question.
    extractor = llm.requests[1]
    assert "Goa beach stay" in str(extractor.contents)
    assert "List up to 6" not in str(extractor.contents)


def test_maps_sources_come_from_attribution_in_any_mcp_result_shape():
    places = {
        "places": [
            {
                "displayName": {"text": "Baga Beach"},
                "googleMapsLinks": {"placeUrl": "https://maps.google.com/?cid=1"},
                "attribution": {
                    "title": "Baga Beach",
                    "url": "https://maps.google.com/?cid=1",
                },
            },
            {"attribution": [{"title": "Fort", "url": "http://not-https.example"}]},
        ]
    }
    as_text = {"content": [{"type": "text", "text": json.dumps(places)}]}
    for result in (places, as_text, {"structuredContent": places}):
        assert orchestrator.maps_sources(result) == [
            {
                "title": "Baga Beach",
                "uri": "https://maps.google.com/?cid=1",
                "maps": True,
            }
        ]


def test_maps_tools_stay_off_without_a_key(monkeypatch):
    monkeypatch.delenv("MAPS_API_KEY", raising=False)
    assert orchestrator.maps_toolset() is None
    monkeypatch.setenv("MAPS_API_KEY", "test-key")
    toolset = orchestrator.maps_toolset()
    assert toolset.inner.tool_filter == list(orchestrator.MAPS_TOOLS)


def test_maps_tools_show_short_declarations_and_call_the_real_tool():
    seen = []

    class Real(orchestrator.BaseTool):
        async def run_async(self, *, args, tool_context):
            seen.append(args)
            return {"ok": True}

    slim = orchestrator.Slim(Real(name="lookup_weather", description="x" * 9000))
    declared = slim._get_declaration()
    assert declared.name == "lookup_weather" and len(str(declared)) < 1500
    out = asyncio.run(
        slim.run_async(args={"location": {"address": "Goa"}}, tool_context=None)
    )
    assert out == {"ok": True}
    assert seen == [{"capabilities": ["WEATHER"], "location": {"address": "Goa"}}]


def test_a_forced_retry_must_call_a_tool_on_its_first_turn_only():
    llm = Scripted(
        replies=[calls(("record_preference", {"destination": "Udaipur"})), text("Ok.")],
        requests=[],
    )
    runner = orchestrator.runner(
        "pip",
        "rules",
        pip_agent.TOOLS.function_declarations,
        lambda *a: {"status": "personal"},
        llm=llm,
    )
    state = {"uid": "u1", "answer_id": "a", "force": ["record_preference"]}
    assert asyncio.run(orchestrator.run(runner, "c", state)) == "Ok."
    first, second = (r.config.tool_config for r in llm.requests)
    assert first.function_calling_config.mode == "ANY"
    assert first.function_calling_config.allowed_function_names == ["record_preference"]
    assert second is None  # after the call it may answer in words
