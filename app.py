from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

import telemetry
from agent_control import router as agent_router
from checkin import router as checkin_router
from intro_voice import router as intro_voice_router
from room_api import router as room_router
from transcript import router as notes_router

telemetry.configure()
app = FastAPI(title="SamePage")
app.include_router(room_router)
app.include_router(agent_router)
app.include_router(notes_router)
app.include_router(checkin_router)
app.include_router(intro_voice_router)


@app.get("/health")
async def health() -> dict[str, str]:
    """Local process health only; does not claim provider readiness."""
    return {"status": "ok"}


# The deployed image serves the built frontend from the same origin as the API,
# so no CORS policy is needed. Local development uses the Vite dev server instead.
FRONTEND = Path(__file__).parent / "frontend" / "dist"
if FRONTEND.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
