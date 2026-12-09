import type { ServerResponse } from "node:http";
import sharp from "sharp";
import { sendJSON } from "./respond.ts";

// The source image: 320×240 RGB, 3 bytes per pixel, from a fixed formula, so
// every service builds the same pixels without a file or a library.
const srcW = 320;
const srcH = 240;
const resizeW = 200;
const resizeH = 150;
const msgOp = "op must be resize or blur";

// GET /users-node/image?op=resize|blur (default resize) builds the source image
// and processes it:
//   - resize: bilinear scaling to 200×150 with sharp (libvips, native code on
//     its own thread pool), the library a Node service would use. Its
//     rounding differs from the hand-written resize, so its checksum and hash
//     do too.
//   - blur: a 3×3 box blur over the whole image, edges clamped, by hand with
//     integer arithmetic as in every service.
// checksum is the sum of the output bytes, hash their FNV-1a (32-bit).
export async function image(res: ServerResponse, url: URL): Promise<void> {
  const op = url.searchParams.get("op") ?? "resize";
  if (op !== "resize" && op !== "blur") return sendJSON(res, 400, { error: msgOp });
  const src = sourceImage();
  const out = op === "resize" ? await resizeNative(src, resizeW, resizeH) : boxBlur(src);
  let sum = 0;
  let h = 2166136261;
  for (let i = 0; i < out.length; i++) {
    sum += out[i]!;
    h = Math.imul(h ^ out[i]!, 16777619);
  }
  const body = {
    op,
    width: op === "resize" ? resizeW : srcW,
    height: op === "resize" ? resizeH : srcH,
    checksum: sum,
    hash: h >>> 0,
  };
  return sendJSON(res, 200, body);
}

function sourceImage(): Uint8Array {
  const src = new Uint8Array(srcW * srcH * 3);
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      for (let c = 0; c < 3; c++) {
        src[(y * srcW + x) * 3 + c] = (x * 31 + y * 17 + c * 85 + ((x * y) >> 4)) & 255;
      }
    }
  }
  return src;
}

// resizeNative resizes raw RGB pixels with sharp's bilinear ("linear") kernel.
async function resizeNative(src: Uint8Array, w2: number, h2: number): Promise<Uint8Array> {
  return sharp(src, { raw: { width: srcW, height: srcH, channels: 3 } })
    .resize(w2, h2, { kernel: "linear", fit: "fill" })
    .raw()
    .toBuffer();
}

// resize is the hand-written bilinear resize, kept to compare with sharp; the
// endpoint uses resizeNative.
export function resize(src: Uint8Array, w2: number, h2: number): Uint8Array {
  const out = new Uint8Array(w2 * h2 * 3);
  for (let dy = 0; dy < h2; dy++) {
    const sy = Math.floor((dy * (srcH - 1) * 256) / (h2 - 1));
    const y0 = sy >> 8;
    const fy = sy & 255;
    const y1 = Math.min(y0 + 1, srcH - 1);
    for (let dx = 0; dx < w2; dx++) {
      const sx = Math.floor((dx * (srcW - 1) * 256) / (w2 - 1));
      const x0 = sx >> 8;
      const fx = sx & 255;
      const x1 = Math.min(x0 + 1, srcW - 1);
      for (let c = 0; c < 3; c++) {
        const p00 = src[(y0 * srcW + x0) * 3 + c]!;
        const p10 = src[(y0 * srcW + x1) * 3 + c]!;
        const p01 = src[(y1 * srcW + x0) * 3 + c]!;
        const p11 = src[(y1 * srcW + x1) * 3 + c]!;
        const v = p00 * (256 - fx) * (256 - fy) + p10 * fx * (256 - fy) + p01 * (256 - fx) * fy + p11 * fx * fy;
        out[(dy * w2 + dx) * 3 + c] = v >> 16;
      }
    }
  }
  return out;
}

function boxBlur(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let ky = -1; ky <= 1; ky++) {
          const yy = Math.min(Math.max(y + ky, 0), srcH - 1);
          for (let kx = -1; kx <= 1; kx++) {
            const xx = Math.min(Math.max(x + kx, 0), srcW - 1);
            s += src[(yy * srcW + xx) * 3 + c]!;
          }
        }
        out[(y * srcW + x) * 3 + c] = Math.floor(s / 9);
      }
    }
  }
  return out;
}
