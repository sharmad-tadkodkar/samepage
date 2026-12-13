"""Wake phrase parsing for Pip. Pure functions over transcript text."""

import re

# "Pip" with common STT spellings; word boundaries keep "pipeline"/"Philip" out.
PIP = r"(?:pip|pipp|pips)"
LEAD = re.compile(
    rf"^\W*(?:(?:hey|hi|hello|ok|okay|oi)\W+)?{PIP}\b[\W]*(?P<rest>.*)$", re.I | re.S
)
TRAIL = re.compile(rf"^(?P<rest>.*?)[,\s]+{PIP}\W*$", re.I | re.S)
HUSH = re.compile(
    rf"\b(?:{PIP}\W+(?:stop|quiet|enough|shush|hush)|(?:stop|thanks|thank you)\W+{PIP})\b",
    re.I,
)


def parse(text: str) -> str | None:
    """The question addressed to Pip, "" for a bare "Hey Pip", or None if not addressed.

    Addressed means the utterance starts with "(hey) Pip" or ends with ", Pip".
    """
    text = text.strip()
    if not text:
        return None
    for pattern in (LEAD, TRAIL):
        if match := pattern.match(text):
            return match["rest"].strip(" ,.;:-")
    return None


def is_hush(text: str) -> bool:
    return bool(HUSH.search(text))


def addressed(text: str) -> bool:
    """Early hint from interim results: the utterance has started with Pip's name."""
    return bool(LEAD.match(text.strip()))
