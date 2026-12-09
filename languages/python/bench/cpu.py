import re

from fastapi import Request, Response
from fastapi.responses import JSONResponse

DEFAULT_N = 50000
MAX_N = 1000000
MSG_N = "n must be an integer from 1 to 1000000"
N_RE = re.compile(r"[0-9]{1,7}")


async def cpu(request: Request) -> Response:
    """GET /users-python/cpu?n=N (default 50000) answers with the number of
    primes up to N, counted by trial division: raw CPU work in the language.
    It runs on the event loop like every other handler; the GIL would
    serialize a thread anyway."""
    n = DEFAULT_N
    raw = request.query_params.get("n")
    if raw is not None:
        if N_RE.fullmatch(raw) is None or not 1 <= int(raw) <= MAX_N:
            return JSONResponse({"error": MSG_N}, status_code=400)
        n = int(raw)
    return JSONResponse({"n": n, "primes": count_primes(n)})


def count_primes(n: int) -> int:
    count = 0
    for i in range(2, n + 1):
        if is_prime(i):
            count += 1
    return count


def is_prime(i: int) -> bool:
    if i % 2 == 0:
        return i == 2
    d = 3
    while d * d <= i:
        if i % d == 0:
            return False
        d += 2
    return True
