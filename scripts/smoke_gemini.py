"""Standalone native-audio/tool spike; no room agent and no recording.

API source: https://ai.google.dev/gemini-api/docs/live-tools
"""

import argparse
import asyncio
import json
import logging

from dotenv import load_dotenv
from google import genai
from google.genai import errors, types
from google.genai.live import AsyncSession

from config import ConfigurationError, GeminiSettings, gemini_settings


async def receive_probe(session: AsyncSession) -> dict[str, int | str]:
    audio_bytes = 0
    tool_calls = 0
    await session.send_client_content(
        turns=types.Content(
            role="user",
            parts=[
                types.Part(
                    text="Call phase_zero_ping, then say 'SamePage connection verified'."
                )
            ],
        ),
        turn_complete=True,
    )
    # receive() may finish at a turn boundary before the tool result's audio.
    while True:
        received = False
        async for message in session.receive():
            received = True
            if message.tool_call:
                if not message.tool_call.function_calls:
                    raise RuntimeError("Empty smoke tool call")
                responses = []
                for call in message.tool_call.function_calls:
                    if call.name != "phase_zero_ping" or call.args:
                        raise RuntimeError("Unexpected smoke tool call")
                    tool_calls += 1
                    responses.append(
                        types.FunctionResponse(
                            id=call.id, name=call.name, response={"status": "ok"}
                        )
                    )
                await session.send_tool_response(function_responses=responses)
            content = message.server_content
            if content and content.model_turn:
                for part in content.model_turn.parts or []:
                    blob = part.inline_data
                    if (
                        blob
                        and blob.mime_type
                        and blob.mime_type.startswith("audio/pcm")
                        and blob.data
                    ):
                        audio_bytes += len(blob.data)
            if content and content.turn_complete and audio_bytes:
                return {
                    "status": "passed" if tool_calls else "partial",
                    "audio_bytes": audio_bytes,
                    "tool_calls": tool_calls,
                }
        if not received:
            raise RuntimeError("Live stream ended without audio")


async def probe(settings: GeminiSettings) -> dict[str, int | str]:
    if settings.provider == "vertex":
        sdk = genai.Client(
            vertexai=True, project=settings.project, location=settings.location
        )
    else:
        sdk = genai.Client(vertexai=False, api_key=settings.api_key)
    async with sdk.aio as client:  # noqa: SIM117 - keep client/session ownership explicit
        async with client.live.connect(
            model=settings.model,
            config=types.LiveConnectConfig(
                response_modalities=[types.Modality.AUDIO],
                tools=[
                    types.Tool(
                        function_declarations=[
                            types.FunctionDeclaration(
                                name="phase_zero_ping",
                                description="Return a harmless connectivity acknowledgement. No arguments.",
                            )
                        ]
                    )
                ],
            ),
        ) as session:
            return await receive_probe(session)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", default=".env")
    parser.add_argument(
        "--mock",
        action="store_true",
        help="No provider calls; never counts as live verification",
    )
    args = parser.parse_args()
    load_dotenv(args.env_file, override=False)
    # Provider exceptions/log records can include URLs, tokens, or model content.
    logging.disable(logging.CRITICAL)
    if args.mock:
        print(
            json.dumps(
                {
                    "status": "mocked",
                    "audio_bytes": 0,
                    "tool_calls": 0,
                    "live_verified": False,
                }
            )
        )
        return 0
    try:
        result = asyncio.run(asyncio.wait_for(probe(gemini_settings()), timeout=45))
    except ConfigurationError as exc:
        print(json.dumps({"status": "blocked", "error": str(exc)}))
        return 2
    except errors.APIError as exc:
        # Output only fixed diagnostic categories, never the provider's text.
        message = str(exc).lower()
        categories = [
            label
            for word, label in [
                ("billing", "billing"),
                ("permission", "permission"),
                ("not found", "not_found"),
                ("not supported", "unsupported"),
                ("quota", "quota"),
                ("not enabled", "api_disabled"),
            ]
            if word in message
        ]
        print(
            json.dumps(
                {
                    "status": "blocked",
                    "error_type": "APIError",
                    "code": exc.code,
                    "categories": categories,
                    "hint": "Check model/region access, billing and enabled APIs. Provider message suppressed.",
                }
            )
        )
        return 1
    except Exception as exc:  # noqa: BLE001 - CLI boundary must redact provider exceptions
        print(
            json.dumps(
                {
                    "status": "blocked",
                    "error_type": type(exc).__name__,
                    "hint": "Check application credentials, model/region access, billing, quota and network. Provider details suppressed.",
                }
            )
        )
        return 1
    print(json.dumps(result))
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
