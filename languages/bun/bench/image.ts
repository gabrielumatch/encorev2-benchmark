import { inflateSync } from "node:zlib";
import { json } from "./respond";

// The source image: 320×240 RGB, 3 bytes per pixel, from a fixed formula, so
// every service builds the same pixels without a file or a library.
const srcW = 320;
const srcH = 240;
const resizeW = 200;
const resizeH = 150;
const msgOp = "op must be resize or blur";

// GET /users-bun/image?op=resize|blur (default resize) builds the source image
// and processes it:
//   - resize: bilinear scaling to 200×150 with Bun's own Bun.Image (native
//     SIMD code on a worker thread), unlike the other services, which do it
//     by hand. Its rounding differs, so its checksum and hash do too.
//   - blur: a 3×3 box blur over the whole image, edges clamped, by hand with
//     integer arithmetic as in every service (Bun.Image has no blur).
// checksum is the sum of the output RGB bytes, hash their FNV-1a (32-bit).
export async function image(url: URL): Promise<Response> {
  const op = url.searchParams.get("op") ?? "resize";
  if (op !== "resize" && op !== "blur") return json({ error: msgOp }, 400);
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
  return json(body);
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

// resizeNative resizes with Bun.Image. It takes and returns encoded images, not
// pixels, so the pixels go in as an uncompressed BMP and come back as a PNG
// with compression 0, whose rows are copied out.
async function resizeNative(src: Uint8Array, w2: number, h2: number): Promise<Uint8Array> {
  const png = await new Bun.Image(bmp(src, srcW, srcH))
    .resize(w2, h2, { filter: "bilinear" })
    .png({ compressionLevel: 0 })
    .bytes();
  return pngRGB(png);
}

// bmp encodes RGB pixels as a 24-bit BMP: a 54-byte header, then the rows
// bottom-up in BGR order (320 × 3 bytes per row is already 4-byte aligned).
function bmp(rgb: Uint8Array, w: number, h: number): Uint8Array {
  const row = w * 3;
  const out = new Uint8Array(54 + row * h);
  const v = new DataView(out.buffer);
  out[0] = 0x42; // "BM"
  out[1] = 0x4d;
  v.setUint32(2, out.length, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, w, true);
  v.setInt32(22, h, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, row * h, true);
  for (let y = 0; y < h; y++) {
    const s = y * row;
    const d = 54 + (h - 1 - y) * row;
    for (let x = 0; x < row; x += 3) {
      out[d + x] = rgb[s + x + 2]!;
      out[d + x + 1] = rgb[s + x + 1]!;
      out[d + x + 2] = rgb[s + x]!;
    }
  }
  return out;
}

// pngRGB returns the RGB bytes of an 8-bit RGBA PNG whose rows use filter 0,
// as Bun.Image writes with compression 0; anything else is an error.
function pngRGB(png: Uint8Array): Uint8Array {
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let w = 0;
  let h = 0;
  const idat: Uint8Array[] = [];
  for (let p = 8; p < png.length; ) {
    const len = v.getUint32(p);
    const type = String.fromCharCode(png[p + 4]!, png[p + 5]!, png[p + 6]!, png[p + 7]!);
    if (type === "IHDR") {
      w = v.getUint32(p + 8);
      h = v.getUint32(p + 12);
      if (png[p + 16] !== 8 || png[p + 17] !== 6) throw new Error("Bun.Image: expected an 8-bit RGBA PNG");
    }
    if (type === "IDAT") idat.push(png.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * 4;
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const r = y * (stride + 1);
    if (raw[r] !== 0) throw new Error("Bun.Image: expected PNG rows without a filter");
    for (let x = 0; x < w; x++) {
      out[(y * w + x) * 3] = raw[r + 1 + x * 4]!;
      out[(y * w + x) * 3 + 1] = raw[r + 2 + x * 4]!;
      out[(y * w + x) * 3 + 2] = raw[r + 3 + x * 4]!;
    }
  }
  return out;
}

// resize is the hand-written bilinear resize the other services use. Bun's
// endpoint uses resizeNative instead; this stays to compare the two.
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
