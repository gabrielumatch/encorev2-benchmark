from fastapi import Response
from fastapi.responses import JSONResponse


async def json_items() -> Response:
    """GET /users-python/json builds 1000 objects on every request and
    serializes them: allocation and JSON encoding."""
    items = []
    for i in range(1, 1001):
        name = f"user_{i}"
        items.append(
            {
                "id": i,
                "username": name,
                "email": f"{name}@example.com",
                "active": i % 2 == 0,
                "tags": ["alpha", "beta"],
            }
        )
    return JSONResponse({"count": len(items), "items": items})
