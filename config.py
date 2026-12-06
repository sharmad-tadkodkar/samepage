"""Small provider configuration boundary. Never include values in errors or repr."""

import os
from dataclasses import dataclass, field
from urllib.parse import urlsplit


class ConfigurationError(ValueError):
    pass


def required(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value or value.startswith("your-"):
        raise ConfigurationError(f"Set {name} in the backend environment.")
    return value


@dataclass(frozen=True)
class LiveKitSettings:
    url: str = field(repr=False)
    api_key: str = field(repr=False)
    api_secret: str = field(repr=False)


def livekit_settings() -> LiveKitSettings:
    url = required("LIVEKIT_URL")
    key = required("LIVEKIT_API_KEY")
    secret = required("LIVEKIT_API_SECRET")
    try:
        parsed = urlsplit(url)
        valid = (
            parsed.scheme == "wss"
            and parsed.hostname
            and not parsed.username
            and not parsed.password
            and not parsed.query
            and not parsed.fragment
        )
    except ValueError:
        valid = False
    if not valid:
        raise ConfigurationError(
            "LIVEKIT_URL must be a wss:// project URL without credentials or query parameters."
        )
    if secret.count(".") == 2:
        raise ConfigurationError(
            "LIVEKIT_API_SECRET must be a project API secret, not a room JWT."
        )
    return LiveKitSettings(url, key, secret)


@dataclass(frozen=True)
class GeminiSettings:
    provider: str
    model: str
    project: str | None = None
    location: str | None = None
    api_key: str | None = field(default=None, repr=False)


def gemini_settings() -> GeminiSettings:
    provider = required("GEMINI_PROVIDER")
    if provider not in {"vertex", "gemini"}:
        raise ConfigurationError("GEMINI_PROVIDER must be vertex or gemini.")
    model = required("GEMINI_LIVE_MODEL")
    if provider == "vertex":
        return GeminiSettings(
            provider,
            model,
            required("GOOGLE_CLOUD_PROJECT"),
            required("GOOGLE_CLOUD_LOCATION"),
        )
    return GeminiSettings(provider, model, api_key=required("GOOGLE_API_KEY"))
