from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, TypeAdapter, ValidationError

MSG_BODY = "body must be a JSON array of items with id, name, email, active, score and tags"


class Item(BaseModel):
    # Strict: no coercion, so "1" is not an id and 1.5 is not an integer,
    # the same rules as the other services.
    model_config = ConfigDict(strict=True)

    id: int
    name: str
    email: str
    active: bool
    score: float
    tags: list[str]


ITEMS = TypeAdapter(list[Item])


async def parse(request: Request) -> JSONResponse:
    """POST /users-python/parse decodes a JSON array of items (the load test
    sends 1,000, about 106 KB) into typed models with pydantic, which parses
    and validates in one pass, and answers what it counted. It is the work
    every API does with a request body."""
    try:
        items = ITEMS.validate_json(await request.body())
    except ValidationError:
        return JSONResponse({"error": MSG_BODY}, status_code=400)
    return JSONResponse(
        {
            "count": len(items),
            "active": sum(1 for it in items if it.active),
            "tags": sum(len(it.tags) for it in items),
            "scoreSum": round(sum(it.score for it in items)),
        }
    )
