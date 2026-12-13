import typing

import enquiry
import orchestrator
import pip_agent
import planning
import private
from gateway import POLICY


def actions(union) -> set[str]:
    members = typing.get_args(typing.get_args(union)[0])
    return {typing.get_args(m.model_fields["action"].annotation)[0] for m in members}


def test_every_tool_and_action_has_a_policy():
    model_tools = (
        {d.name for d in pip_agent.TOOLS.function_declarations}
        | {d.name for d in private.TOOL.function_declarations}
        | set(orchestrator.MAPS_TOOLS)
    )
    human = actions(planning.PlanAction) | actions(enquiry.EnquiryAction)
    assert model_tools | human <= POLICY.keys()
    for name in model_tools:
        assert POLICY[name]["caller"] == "model"


def test_no_model_tool_has_an_external_effect():
    assert all(
        p["effect"] != "external" for p in POLICY.values() if p["caller"] == "model"
    )
    external = {n for n, p in POLICY.items() if p["effect"] == "external"}
    assert external == {"confirm_action", "send_enquiry"}
    assert all(POLICY[n]["gate"] == "unanimous_owner" for n in external)
