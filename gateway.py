"""Action Gateway: every tool the model can call and every human action, with who
may call it, the approval it needs and its effect. Code enforces each gate (see
the module named in `where`); tests/test_gateway.py keeps this table complete
and checks that no model-callable entry has an external effect.

gate values:
  none                read only
  asker_turn          writes as the asker, with their consent, while their answer is current
  owner_confirms      stays pending until the room owner confirms it
  needs_budget        needs a confirmed group budget
  needs_approval      needs a unanimously approved, current proposal; creates a draft only
  resets_votes        any edit, the recipient included, clears every vote
  frozen_voters       only members frozen for this revision vote; strict true/false
  unanimous_owner     every frozen voter approved this exact revision, then the owner confirms
  member_saves        the member saves or discards each item themselves
"""

POLICY = {
    # Pip in the room (pip_agent.TOOLS)
    "look_up": {
        "caller": "model",
        "gate": "none",
        "effect": "read",
        "where": "integrations",
    },
    # Google Maps MCP tools (orchestrator.MAPS_TOOLS), only when MAPS_API_KEY is set
    "compute_routes": {
        "caller": "model",
        "gate": "none",
        "effect": "read",
        "where": "orchestrator",
    },
    "lookup_weather": {
        "caller": "model",
        "gate": "none",
        "effect": "read",
        "where": "orchestrator",
    },
    "search_places": {
        "caller": "model",
        "gate": "none",
        "effect": "read",
        "where": "orchestrator",
    },
    "record_preference": {
        "caller": "model",
        "gate": "asker_turn",
        "effect": "room",
        "where": "decision_board",
    },
    "propose_budget": {
        "caller": "model",
        "gate": "owner_confirms",
        "effect": "room",
        "where": "decision_board",
    },
    "start_research": {
        "caller": "model",
        "gate": "needs_budget",
        "effect": "room",
        "where": "planning",
    },
    "draft_vendor_enquiry": {
        "caller": "model",
        "gate": "needs_approval",
        "effect": "room",
        "where": "enquiry",
    },
    "update_canvas": {
        "caller": "model",
        "gate": "asker_turn",
        "effect": "room",
        "where": "canvas",
    },
    # Pip in a private check-in (private.TOOL)
    "note_private": {
        "caller": "model",
        "gate": "member_saves",
        "effect": "private",
        "where": "private",
    },
    # Plan page (planning.PlanAction)
    "select_option": {
        "caller": "owner",
        "gate": "needs_approval",
        "effect": "room",
        "where": "planning",
    },
    "vote": {
        "caller": "member",
        "gate": "frozen_voters",
        "effect": "room",
        "where": "planning",
    },
    "prepare_action": {
        "caller": "owner",
        "gate": "needs_approval",
        "effect": "room",
        "where": "planning",
    },
    "confirm_action": {
        "caller": "owner",
        "gate": "unanimous_owner",
        "effect": "external",
        "where": "planning",
    },
    # Vendor enquiries (enquiry.EnquiryAction)
    "draft_enquiry": {
        "caller": "owner",
        "gate": "needs_approval",
        "effect": "room",
        "where": "enquiry",
    },
    "edit_enquiry": {
        "caller": "member",
        "gate": "resets_votes",
        "effect": "room",
        "where": "enquiry",
    },
    "vote_enquiry": {
        "caller": "member",
        "gate": "frozen_voters",
        "effect": "room",
        "where": "enquiry",
    },
    "send_enquiry": {
        "caller": "owner",
        "gate": "unanimous_owner",
        "effect": "external",
        "where": "enquiry",
    },
    "check_replies": {
        "caller": "member",
        "gate": "none",
        "effect": "read",
        "where": "enquiry",
    },
}
