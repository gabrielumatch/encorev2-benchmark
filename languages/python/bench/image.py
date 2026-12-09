import asyncio

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from PIL import Image

# The source image: 320×240 RGB, 3 bytes per pixel, from a fixed formula, so
# every service builds the same pixels without a file or a library.
SRC_W = 320
SRC_H = 240
RESIZE_W = 200
RESIZE_H = 150
MSG_OP = "op must be resize or blur"


async def image(request: Request) -> Response:
    """GET /users-python/image?op=resize|blur (default resize) builds the
    source image and processes it:

    - resize: bilinear scaling to 200×150 with Pillow (native code, which
      releases the GIL), in a worker thread so the event loop stays free.
      Its rounding differs from the hand-written resize, so its checksum and
      hash do too.
    - blur: a 3×3 box blur over the whole image, edges clamped, by hand with
      integer arithmetic as in every service.

    checksum is the sum of the output bytes, hash their FNV-1a (32-bit).
    """
    op = request.query_params.get("op", "resize")
    if op not in ("resize", "blur"):
        return JSONResponse({"error": MSG_OP}, status_code=400)
    src = source_image()
    if op == "resize":
        out = await asyncio.to_thread(resize_native, src, RESIZE_W, RESIZE_H)
    else:
        out = box_blur(src)
    h = 2166136261
    for b in out:
        h = ((h ^ b) * 16777619) & 0xFFFFFFFF
    return JSONResponse(
        {
            "op": op,
            "width": RESIZE_W if op == "resize" else SRC_W,
            "height": RESIZE_H if op == "resize" else SRC_H,
            "checksum": sum(out),
            "hash": h,
        }
    )


def source_image() -> bytearray:
    src = bytearray(SRC_W * SRC_H * 3)
    for y in range(SRC_H):
        for x in range(SRC_W):
            for c in range(3):
                src[(y * SRC_W + x) * 3 + c] = (x * 31 + y * 17 + c * 85 + ((x * y) >> 4)) & 255
    return src


def resize_native(src: bytearray, w2: int, h2: int) -> bytes:
    """Resizes raw RGB pixels with Pillow's bilinear filter."""
    img = Image.frombytes("RGB", (SRC_W, SRC_H), bytes(src))
    return img.resize((w2, h2), Image.Resampling.BILINEAR).tobytes()


def resize(src: bytearray, w2: int, h2: int) -> bytearray:
    """The hand-written bilinear resize, kept to compare with Pillow; the
    endpoint uses resize_native."""
    out = bytearray(w2 * h2 * 3)
    for dy in range(h2):
        sy = dy * (SRC_H - 1) * 256 // (h2 - 1)
        y0, fy = sy >> 8, sy & 255
        y1 = min(y0 + 1, SRC_H - 1)
        for dx in range(w2):
            sx = dx * (SRC_W - 1) * 256 // (w2 - 1)
            x0, fx = sx >> 8, sx & 255
            x1 = min(x0 + 1, SRC_W - 1)
            for c in range(3):
                p00 = src[(y0 * SRC_W + x0) * 3 + c]
                p10 = src[(y0 * SRC_W + x1) * 3 + c]
                p01 = src[(y1 * SRC_W + x0) * 3 + c]
                p11 = src[(y1 * SRC_W + x1) * 3 + c]
                v = p00 * (256 - fx) * (256 - fy) + p10 * fx * (256 - fy) + p01 * (256 - fx) * fy + p11 * fx * fy
                out[(dy * w2 + dx) * 3 + c] = v >> 16
    return out


def box_blur(src: bytearray) -> bytearray:
    out = bytearray(len(src))
    for y in range(SRC_H):
        for x in range(SRC_W):
            for c in range(3):
                s = 0
                for ky in (-1, 0, 1):
                    yy = min(max(y + ky, 0), SRC_H - 1)
                    for kx in (-1, 0, 1):
                        xx = min(max(x + kx, 0), SRC_W - 1)
                        s += src[(yy * SRC_W + xx) * 3 + c]
                out[(y * SRC_W + x) * 3 + c] = s // 9
    return out
