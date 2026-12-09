import re

from fastapi import Request, Response
from fastapi.responses import JSONResponse

from .rng import Rng

DEFAULT_N = 10000
MAX_N = 1000000
MSG_N = "n must be an integer from 1 to 1000000"
MSG_ALGO = "algo must be merge or builtin"
N_RE = re.compile(r"[0-9]{1,7}")


async def sort(request: Request) -> Response:
    """GET /users-python/sort?n=N&algo=merge|builtin (defaults 10000 and
    merge) generates N pseudo-random numbers and sorts them:

    - merge: a bottom-up merge sort written by hand, the same in every
      service, so the language does all the work.
    - builtin: the standard list.sort (Timsort, written in C).
    """
    n = DEFAULT_N
    raw = request.query_params.get("n")
    if raw is not None:
        if N_RE.fullmatch(raw) is None or not 1 <= int(raw) <= MAX_N:
            return JSONResponse({"error": MSG_N}, status_code=400)
        n = int(raw)
    algo = request.query_params.get("algo", "merge")
    if algo not in ("merge", "builtin"):
        return JSONResponse({"error": MSG_ALGO}, status_code=400)
    a = Rng().list(n)
    if algo == "merge":
        a = merge_sort(a)
    else:
        a.sort()
    return JSONResponse(
        {
            "algo": algo,
            "n": n,
            "first": a[0],
            "middle": a[n // 2],
            "last": a[n - 1],
            "sorted": is_sorted(a),
        }
    )


def merge_sort(a: list[int]) -> list[int]:
    """Sorts bottom-up: merges runs of width 1, 2, 4, ... back and forth
    between a and one buffer, and returns whichever holds the result."""
    n = len(a)
    src, dst = a, [0] * n
    width = 1
    while width < n:
        for lo in range(0, n, 2 * width):
            mid = min(lo + width, n)
            hi = min(lo + 2 * width, n)
            i, j, k = lo, mid, lo
            while i < mid and j < hi:
                if src[i] <= src[j]:
                    dst[k] = src[i]
                    i += 1
                else:
                    dst[k] = src[j]
                    j += 1
                k += 1
            while i < mid:
                dst[k] = src[i]
                i += 1
                k += 1
            while j < hi:
                dst[k] = src[j]
                j += 1
                k += 1
        src, dst = dst, src
        width *= 2
    return src


def is_sorted(a: list[int]) -> bool:
    for i in range(1, len(a)):
        if a[i - 1] > a[i]:
            return False
    return True
