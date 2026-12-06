"""Small deterministic floor policy. No model content or identity guesses."""

import time
from dataclasses import dataclass


@dataclass
class Floor:
    owner: str | None = None
    generation: int = 0
    state: str = "idle"
    started: float = 0

    def begin(self, uid: str) -> int:
        if self.state == "listening" and self.owner != uid:
            raise ValueError("Another participant is speaking to AI.")
        self.generation += 1
        self.owner, self.state, self.started = uid, "listening", time.monotonic()
        return self.generation

    def commit(self, uid: str, generation: int):
        if (
            self.owner != uid
            or generation != self.generation
            or self.state != "listening"
        ):
            raise ValueError("This is not your active turn.")
        self.state = "processing"

    def cancel(self):
        self.generation += 1
        self.owner = None
        self.state = "interrupted"
