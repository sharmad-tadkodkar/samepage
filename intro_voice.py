"""Pip's spoken intro lines, in the same Cloud TTS voice Pip uses in rooms."""

from fastapi import APIRouter, HTTPException, Response
from google.cloud import texttospeech

from config import pip_settings

# Must match LINES in frontend/src/Intro.tsx. Fixed text, so nobody can make Pip say anything else.
LINES = (
    "Hi, I'm Pip.",
    "I'm here to listen to you all, and help everyone decide.",
    "And your secrets? Safe with me.",
)
router = APIRouter()
cache: dict[int, bytes] = {}  # at most three syntheses per process


@router.get("/api/v1/intro-voice/{line}")
async def intro_voice(line: int) -> Response:
    if line not in range(len(LINES)):
        raise HTTPException(404)
    if line not in cache:
        voice = pip_settings().tts_voice
        reply = await texttospeech.TextToSpeechAsyncClient().synthesize_speech(
            input=texttospeech.SynthesisInput(text=LINES[line]),
            voice=texttospeech.VoiceSelectionParams(
                name=voice, language_code="-".join(voice.split("-")[:2])
            ),
            audio_config=texttospeech.AudioConfig(
                audio_encoding=texttospeech.AudioEncoding.MP3
            ),
        )
        cache[line] = reply.audio_content
    return Response(
        cache[line],
        media_type="audio/mpeg",
        headers={"Cache-Control": "public, max-age=86400"},
    )
