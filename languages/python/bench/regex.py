import re

from fastapi.responses import JSONResponse

from .rng import Rng

WORDS = ["get", "post", "users", "orders", "error", "ok", "timeout", "user", "id", "alice", "bob", "carol"]


def log_text() -> str:
    """The log text every users-* service builds once, from the shared
    xorshift32 sequence: about 100 KB of words, e-mail addresses and
    timestamps."""
    r = Rng()
    parts: list[str] = []
    size = 0
    while size < 100000:
        n = r.next() % 4
        if n == 0:
            part = f"{WORDS[r.next() % 12]}{r.next() % 1000}@example{r.next() % 50}.com "
        elif n == 1:
            part = f"2026-12-{1 + r.next() % 28:02d}T{r.next() % 24}:{r.next() % 60}:00Z "
        else:
            part = f"{WORDS[r.next() % 12]} "
        parts.append(part)
        size += len(part)
    return "".join(parts)


TEXT = log_text()
EMAIL = re.compile(r"[a-z]+[0-9]*@[a-z]+[0-9]*\.com")
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{1,2}:[0-9]{1,2}:[0-9]{2}Z")


async def regex() -> JSONResponse:
    """GET /users-python/regex finds every e-mail address and timestamp in
    the log text with the standard re module. Checksum: the sum of the match
    offsets."""
    emails = dates = checksum = 0
    for m in EMAIL.finditer(TEXT):
        emails += 1
        checksum += m.start()
    for m in DATE.finditer(TEXT):
        dates += 1
        checksum += m.start()
    return JSONResponse({"bytes": len(TEXT), "emails": emails, "dates": dates, "checksum": checksum})
