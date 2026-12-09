from fastapi import Response
from fastapi.responses import JSONResponse


async def ping() -> Response:
    """GET /users-python/ping answers {"ok":true}: the cost of the HTTP stack alone."""
    return JSONResponse({"ok": True})
