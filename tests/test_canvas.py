import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import room_api as rooms
from app import app
from canvas import Update, VoiceEdit, apply, learn, snapshot


def test_pip_sorts_talk_onto_cards_and_respects_locked_ones():
    data = {}
    learn(data, [Update(category="areas", add=["Anjuna", " anjuna ", "Assagao"])], 1)
    learn(data, [Update(category="stay", add=["Villa"], pick=["villa"], ready=True)], 2)
    learn(data, [Update(category="destination", add=["Goa"])], 3)  # not a card
    view = snapshot(data["canvas"])
    areas, stay = view["topics"]
    assert [(o["label"], o["mentions"]) for o in areas["options"]] == [
        ("Anjuna", 2),
        ("Assagao", 1),
    ]
    assert (areas["state"], stay["state"]) == ("discussing", "awaiting")
    assert view["active"] == {"category": "stay", "at": 2}
    data["canvas"]["topics"]["stay"]["agreed"] = True
    assert learn(data, [Update(category="stay", add=["Hostel"])], 4) == 0
    assert len(data["canvas"]["topics"]["stay"]["options"]) == 1
    learn(data, [Update(category="food", add=[str(i) for i in range(20)])], 5)
    assert len(data["canvas"]["topics"]["food"]["options"]) == 6  # six per update


def test_members_add_and_shortlist_and_only_the_host_locks(client, state, screened):
    url = "/api/v1/rooms/room-one/canvas"
    state["members"]["bob"] = rooms.member("bob", "Bob")
    added = client.post(
        url, json={"action": "add", "category": "vibe", "label": "Relaxed"}
    )
    assert screened == ["Relaxed"]
    option = added.json()["canvas"]["topics"][0]["options"][0]
    pick = {
        "action": "pick",
        "category": "vibe",
        "option_id": option["id"],
        "picked": True,
    }
    assert (
        client.post(url, json=pick).json()["canvas"]["topics"][0]["state"]
        == "shortlisted"
    )
    lock = {"action": "agree", "category": "vibe", "agreed": True}
    assert client.post(url, json=lock).status_code == 403
    app.dependency_overrides[rooms.identity] = lambda: "alice"
    assert (
        client.post(url, json=lock).json()["canvas"]["topics"][0]["state"] == "agreed"
    )
    rooms.mutate(
        "room-one", "bob", "canvas", VoiceEdit(category="stay", add=[{"label": "Hut"}])
    )
    assert screened[-1] == "Hut"  # Pip's labels are screened like typed ones
    wrong = {"action": "add", "category": "budget", "label": "x"}
    assert client.post(url, json=wrong).status_code == 422


def test_pip_edits_by_label_with_links_and_only_the_host_locks():
    data = {"owner": "alice"}

    def edit(uid="bob", **body):
        apply(data, uid, VoiceEdit(category="stay", **body))
        return {o["label"]: o for o in data["canvas"]["topics"]["stay"]["options"]}

    hut = "https://maps.google.com/?cid=1"
    opts = edit(add=[{"label": "Beach Hut", "url": hut}, {"label": "Villa"}])
    assert opts["Beach Hut"]["url"] == hut and "url" not in opts["Villa"]
    assert data["canvas"]["active"]["category"] == "stay"  # glows as Pip's card
    villa = "https://www.airbnb.co.in/rooms/2"
    assert edit(add=[{"label": "villa", "url": villa}])["Villa"]["url"] == villa
    assert edit(pick=["beach hut", "Villa"])["Beach Hut"]["picked"] is True
    assert edit(unpick=["Villa"])["Villa"]["picked"] is False
    with pytest.raises(HTTPException) as missing:  # all or nothing
        edit(remove=["Villa", "Hostel"])
    assert missing.value.status_code == 404 and "Hostel" in missing.value.detail
    assert list(edit(remove=["Villa"])) == ["Beach Hut"]
    with pytest.raises(HTTPException) as guest:
        edit(agreed=True)
    assert guest.value.status_code == 403
    edit("alice", agreed=True)
    assert snapshot(data["canvas"])["topics"][0]["state"] == "agreed"
    with pytest.raises(HTTPException) as locked:
        edit(add=[{"label": "Hostel"}])
    assert locked.value.status_code == 409
    assert "Hostel" in edit("alice", agreed=False, add=[{"label": "Hostel"}])
    with pytest.raises(ValidationError):
        VoiceEdit(category="stay", add=[{"label": "X", "url": "javascript:alert(1)"}])
