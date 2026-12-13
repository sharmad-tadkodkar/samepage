"""Structured logs for Cloud Logging: one JSON object per stdout line.

Events carry IDs, states, counts and timings only: never transcripts, board text,
prompts, tokens or credentials. The voice worker already logs JSON through the
LiveKit CLI, which keeps the same extra fields.
"""

import json
import logging
import os
import sys

STANDARD = set(logging.makeLogRecord({}).__dict__) | {"message", "asctime"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "severity": record.levelname,
            "message": record.getMessage(),
            "logger": record.name,
        }
        entry |= {k: v for k, v in record.__dict__.items() if k not in STANDARD}
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, default=str)


def configure() -> None:
    """JSON logs when LOG_FORMAT=json (set in the deployed image)."""
    if os.getenv("LOG_FORMAT") != "json":
        return
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(logging.INFO)


def event(logger: logging.Logger, name: str, **fields: object) -> None:
    """One telemetry event; `fields` become top-level JSON keys."""
    logger.info(name, extra={"event": name, "severity": "INFO", **fields})
