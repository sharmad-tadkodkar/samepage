"""Manual Vertex audio turn compatibility for the pinned Google plugin."""

from google.genai import types
from livekit.plugins.google.realtime import ClientEvents, RealtimeModel
from livekit.plugins.google.realtime.realtime_api import RealtimeSession


class ManualAudioSession(RealtimeSession):
    _last_was_activity_end = False

    def _send_client_event(self, event: ClientEvents) -> None:
        followed_audio_end = self._last_was_activity_end
        self._last_was_activity_end = (
            isinstance(event, types.LiveClientRealtimeInput)
            and event.activity_end is not None
        )
        if (
            followed_audio_end
            and isinstance(event, types.LiveClientContent)
            and event.turn_complete
            and not event.turns
        ):
            # Vertex already responds to activity_end. The plugin's following
            # empty turn competes with the audio turn and can trigger ungrounded
            # tool calls. Preserve the SDK's generation and playout handling.
            return
        super()._send_client_event(event)


class ManualAudioModel(RealtimeModel):
    def session(self, *, turn_detection_disabled: bool = False) -> ManualAudioSession:
        session = ManualAudioSession(self)
        self._sessions.add(session)
        return session
