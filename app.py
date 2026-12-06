from fastapi import FastAPI

from agent_control import router as agent_router
from room_api import router as room_router

app = FastAPI(title="SamePage")
app.include_router(room_router)
app.include_router(agent_router)


@app.get("/health")
async def health() -> dict[str, str]:
    """Local process health only; does not claim provider readiness."""
    return {"status": "ok"}
