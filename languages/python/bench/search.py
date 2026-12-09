from fastapi import Request, Response
from fastapi.responses import JSONResponse

from .rng import Rng

MSG_ALGO = "algo must be linear, binary or hash"


def search_linear() -> dict[str, object]:
    """Scans 10,000 pseudo-random numbers for each of 100 values, half present
    and half absent. Checksum: the sum of the indices found."""
    size, queries = 10000, 100
    a = Rng().list(size)
    found = checksum = 0
    for q in range(queries):
        v = a[(q * 97) % size] if q % 2 == 0 else 1000000 + q  # present / absent
        for i in range(size):
            if a[i] == v:
                found += 1
                checksum += i
                break
    return {"algo": "linear", "size": size, "queries": queries, "found": found, "checksum": checksum}


def search_binary() -> dict[str, object]:
    """Binary search, written by hand, for 10,000 pseudo-random values in the
    sorted list 0, 2, 4, ... (100,000 items). Checksum: the sum of the indices
    found."""
    size, queries = 100000, 10000
    a = [i * 2 for i in range(size)]
    r = Rng()
    found = checksum = 0
    for _ in range(queries):
        v = r.next() % (size * 2)
        lo, hi = 0, size - 1
        while lo <= hi:
            mid = (lo + hi) // 2
            if a[mid] == v:
                found += 1
                checksum += mid
                break
            elif a[mid] < v:
                lo = mid + 1
            else:
                hi = mid - 1
    return {"algo": "binary", "size": size, "queries": queries, "found": found, "checksum": checksum}


def search_hash() -> dict[str, object]:
    """Puts 100,000 pseudo-random numbers in the standard set and looks up
    10,000 more. Checksum: the sum of the values found."""
    size, queries = 100000, 10000
    r = Rng()
    values = set()
    for _ in range(size):
        values.add(r.next() % 1000000)
    found = checksum = 0
    for _ in range(queries):
        v = r.next() % 1000000
        if v in values:
            found += 1
            checksum += v
    return {"algo": "hash", "size": size, "queries": queries, "found": found, "checksum": checksum}


SEARCHES = {"linear": search_linear, "binary": search_binary, "hash": search_hash}


async def search(request: Request) -> Response:
    """GET /users-python/search?algo=linear|binary|hash (default linear)
    builds a list and looks values up in it. The data is rebuilt on every
    request, and building it is part of the cost."""
    run = SEARCHES.get(request.query_params.get("algo", "linear"))
    if run is None:
        return JSONResponse({"error": MSG_ALGO}, status_code=400)
    return JSONResponse(run())
