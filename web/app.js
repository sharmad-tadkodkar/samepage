const $ = id => document.getElementById(id);
let code = new URLSearchParams(location.search).get("room");
let session, id, state, socket, voiceRoom, draftVersion;
const error = message => $("error").textContent = message;
const prefix = () => "/api/rooms/" + encodeURIComponent(code);
const saved = () => "samepage:" + code;
const money = Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
$("join-button").textContent = code ? "Join room" : "Create room";

async function post(path, body, token = session) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = token;
  const res = await fetch(path, {method: "POST", headers, body: JSON.stringify(body ?? {})});
  const data = await res.json();
  if (!res.ok) throw Error(typeof data.detail === "string" ? data.detail : "Check your inputs and try again.");
  return data;
}

function render(next) {
  if (state && next.revision < state.revision) return;
  state = next;
  $("people").textContent = next.people.map(p => p.name).join(" · ") + " (" + next.people.length + "/2)";
  $("connection").textContent = socket?.readyState === WebSocket.OPEN ? "Board synced" : "Connecting to board…";
  const p = next.proposal;
  $("card").textContent = p ? [
    p.venue + " · Proposal " + next.version,
    money.format(p.budget) + " cap · " + (p.covered ? "Covered venue required" : "Indoor or outdoor"),
    next.confirmed ? "Confirmed by both participants" : next.approvals.length + "/2 approvals",
  ].join("\n") : "No proposal yet.";
  $("approve").hidden = !p;
  $("approve").disabled = next.approvals.includes(id);
  if (draftVersion === undefined) draftVersion = next.version;
  $("submit").textContent = draftVersion === next.version ? "Publish proposal" : "Review new version";
}

function watch() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(proto + "//" + location.host + prefix() + "/state");
  socket.onopen = () => socket.send(JSON.stringify({ session }));
  socket.onmessage = event => render(JSON.parse(event.data));
  socket.onclose = event => {
    if (event.code === 1008) {
      $("connection").textContent = "Room session expired. Reopen or create a new room.";
      return;
    }
    $("connection").textContent = "Connection lost. Reconnecting…";
    setTimeout(watch, 1500);
  };
}

$("join").addEventListener("submit", async event => {
  event.preventDefault();
  error("");
  $("join-button").disabled = true;
  try {
    if (!code) {
      ({ code } = await post("/api/rooms"));
      history.replaceState(null, "", "?room=" + encodeURIComponent(code));
    }
    const joined = await post(prefix() + "/join", { name: $("name").value }, sessionStorage.getItem(saved()));
    ({ session, id } = joined);
    sessionStorage.setItem(saved(), session);
    $("invite").href = location.origin + "/?room=" + encodeURIComponent(code);
    $("entry").hidden = true;
    $("room").hidden = false;
    $("voice").disabled = !joined.voice;
    $("voice-status").textContent = joined.voice ? "Microphone stays off until you join voice." : "Board-only mode. Add LiveKit settings to enable voice.";
    render(joined.state);
    watch();
  } catch (e) {
    error(e.message);
  } finally {
    $("join-button").disabled = false;
  }
});

$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("invite").href);
    $("copy").textContent = "Copied";
  } catch {
    error("Copy the address from the room invite link.");
  }
};

$("proposal").addEventListener("submit", async event => {
  event.preventDefault();
  error("");
  if (draftVersion !== state.version) {
    draftVersion = state.version;
    render(state);
    error("Review the current card. Submit again if you still want to replace it.");
    return;
  }
  $("submit").disabled = true;
  try {
    const next = await post(prefix() + "/proposal", {
      venue: $("venue").value, budget: Number($("budget").value),
      covered: $("covered").checked, version: draftVersion,
    });
    draftVersion = next.version;
    render(next);
  } catch (e) { error(e.message); }
  finally { $("submit").disabled = false; }
});

$("approve").onclick = async () => {
  error("");
  try { render(await post(prefix() + "/approve", { version: state.version })); }
  catch (e) { error(e.message); }
};

$("voice").onclick = async () => {
  error("");
  $("voice").disabled = true;
  try {
    if (voiceRoom) { await voiceRoom.disconnect(); return; }
    const { Room, RoomEvent, Track } = await import("https://cdn.jsdelivr.net/npm/livekit-client@2.25.0/+esm");
    const credentials = await post(prefix() + "/voice");
    voiceRoom = new Room();
    voiceRoom.on(RoomEvent.TrackSubscribed, track => {
      if (track.kind === Track.Kind.Audio) $("audio").append(track.attach());
    });
    voiceRoom.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => el.remove()));
    voiceRoom.on(RoomEvent.Disconnected, () => {
      voiceRoom = null;
      $("audio").replaceChildren();
      $("voice").textContent = "Join voice";
      $("mic").hidden = true;
      $("voice-status").textContent = "Voice disconnected.";
    });
    await voiceRoom.connect(credentials.url, credentials.token);
    await voiceRoom.startAudio();
    await voiceRoom.localParticipant.setMicrophoneEnabled(true);
    $("voice").textContent = "Leave voice";
    $("mic").hidden = false;
    $("mic").textContent = "Mute mic";
    $("voice-status").textContent = "Voice connected. Wear headphones for the two-person test.";
  } catch (e) {
    if (voiceRoom) { await voiceRoom.disconnect(); voiceRoom = null; }
    error(e.message);
  } finally { $("voice").disabled = false; }
};

$("mic").onclick = async () => {
  if (!voiceRoom) return;
  const enabled = !voiceRoom.localParticipant.isMicrophoneEnabled;
  try {
    await voiceRoom.localParticipant.setMicrophoneEnabled(enabled);
    $("mic").textContent = enabled ? "Mute mic" : "Unmute mic";
  } catch (e) { error(e.message); }
};
