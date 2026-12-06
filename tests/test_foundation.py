import asyncio
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from google.genai import types

from app import app
from config import ConfigurationError, gemini_settings, livekit_settings
from scripts import smoke_gemini


@pytest.fixture(autouse=True)
def no_credentials(monkeypatch):
    for key in [
        "LIVEKIT_URL",
        "LIVEKIT_API_KEY",
        "LIVEKIT_API_SECRET",
        "GEMINI_PROVIDER",
        "GEMINI_LIVE_MODEL",
        "GOOGLE_CLOUD_PROJECT",
        "GOOGLE_CLOUD_LOCATION",
        "GOOGLE_API_KEY",
    ]:
        monkeypatch.delenv(key, raising=False)


def test_health_and_legacy_frontend_without_credentials():
    with TestClient(app) as client:
        assert client.get("/health").json() == {"status": "ok"}
        assert client.get("/").status_code == 200


def test_missing_voice_configuration_is_safe_and_actionable(caplog):
    with TestClient(app) as client:
        code = client.post("/api/rooms").json()["code"]
        path = f"/api/rooms/{code}"
        session = client.post(f"{path}/join", json={"name": "Smoke"}).json()["session"]
        response = client.post(f"{path}/voice", headers={"Authorization": session})
        assert response.status_code == 503
        assert "LIVEKIT_URL" in response.json()["detail"]
        assert session not in caplog.text


@pytest.mark.parametrize(
    "url,secret,field",
    [
        ("https://example.com", "synthetic-secret", "LIVEKIT_URL"),
        ("wss://example.com?token=synthetic-secret", "synthetic-secret", "LIVEKIT_URL"),
        ("wss://example.com", "header.payload.signature", "LIVEKIT_API_SECRET"),
    ],
)
def test_invalid_livekit_configuration_never_echoes_values(
    monkeypatch, url, secret, field
):
    monkeypatch.setenv("LIVEKIT_URL", url)
    monkeypatch.setenv("LIVEKIT_API_KEY", "synthetic-key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", secret)
    with pytest.raises(ConfigurationError) as error:
        livekit_settings()
    assert field in str(error.value)
    assert secret not in str(error.value)
    assert url not in str(error.value)


def test_gemini_requires_explicit_provider_and_vertex_location(monkeypatch):
    with pytest.raises(ConfigurationError, match="GEMINI_PROVIDER"):
        gemini_settings()
    monkeypatch.setenv("GEMINI_PROVIDER", "vertex")
    monkeypatch.setenv("GEMINI_LIVE_MODEL", "configured-model")
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "synthetic-project")
    with pytest.raises(ConfigurationError, match="GOOGLE_CLOUD_LOCATION"):
        gemini_settings()


def test_gemini_api_key_is_hidden_from_repr(monkeypatch):
    monkeypatch.setenv("GEMINI_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_LIVE_MODEL", "configured-model")
    monkeypatch.setenv("GOOGLE_API_KEY", "synthetic-secret")
    assert "synthetic-secret" not in repr(gemini_settings())


class FakeSession:
    def __init__(self, turns):
        self.turns = iter(turns)
        self.responses = []

    async def send_client_content(self, **kwargs):
        pass

    async def send_tool_response(self, **kwargs):
        self.responses.extend(kwargs["function_responses"])

    async def receive(self):
        for message in next(self.turns, []):
            yield message


def audio_turn():
    return types.LiveServerMessage(
        server_content=types.LiveServerContent(
            model_turn=types.Content(
                parts=[
                    types.Part(
                        inline_data=types.Blob(
                            data=b"\x01\x00" * 20, mime_type="audio/pcm;rate=24000"
                        )
                    )
                ]
            ),
            turn_complete=True,
        )
    )


def test_probe_receives_audio_and_answers_only_the_ping_tool():
    session = FakeSession(
        [
            [
                types.LiveServerMessage(
                    tool_call=types.LiveServerToolCall(
                        function_calls=[
                            types.FunctionCall(
                                id="probe", name="phase_zero_ping", args={}
                            )
                        ]
                    )
                )
            ],
            [audio_turn()],
        ]
    )
    assert asyncio.run(smoke_gemini.receive_probe(session)) == {
        "status": "passed",
        "audio_bytes": 40,
        "tool_calls": 1,
    }
    assert session.responses[0].id == "probe"
    assert session.responses[0].response == {"status": "ok"}


def test_audio_without_tool_is_partial():
    assert (
        asyncio.run(smoke_gemini.receive_probe(FakeSession([[audio_turn()]])))["status"]
        == "partial"
    )


def test_text_only_or_empty_stream_cannot_pass():
    session = FakeSession(
        [
            [
                types.LiveServerMessage(
                    server_content=types.LiveServerContent(turn_complete=True)
                )
            ]
        ]
    )
    with pytest.raises(RuntimeError):
        asyncio.run(smoke_gemini.receive_probe(session))


@pytest.mark.parametrize(
    "name,args", [("unapproved_action", {}), ("phase_zero_ping", {"unexpected": True})]
)
def test_unexpected_tool_is_rejected(name, args):
    session = FakeSession(
        [
            [
                types.LiveServerMessage(
                    tool_call=types.LiveServerToolCall(
                        function_calls=[types.FunctionCall(name=name, args=args)]
                    )
                )
            ]
        ]
    )
    with pytest.raises(RuntimeError):
        asyncio.run(smoke_gemini.receive_probe(session))
    assert not session.responses


def test_mock_command_never_claims_live_verification(monkeypatch, capsys):
    monkeypatch.setattr(
        "sys.argv", ["smoke_gemini", "--mock", "--env-file", "/nonexistent"]
    )
    assert smoke_gemini.main() == 0
    result = json.loads(capsys.readouterr().out)
    assert result["status"] == "mocked" and result["live_verified"] is False


def test_provider_failure_does_not_print_secret(monkeypatch, capsys):
    async def fail(_):
        raise RuntimeError("synthetic-secret")

    monkeypatch.setattr("sys.argv", ["smoke_gemini", "--env-file", "/nonexistent"])
    monkeypatch.setattr(smoke_gemini, "gemini_settings", lambda: SimpleNamespace())
    monkeypatch.setattr(smoke_gemini, "probe", fail)
    assert smoke_gemini.main() == 1
    assert "synthetic-secret" not in capsys.readouterr().out
