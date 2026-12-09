import { json } from "./respond";
import { Rng } from "./rng";

const defaultN = 10000;
const maxN = 1000000;
const msgN = "n must be an integer from 1 to 1000000";
const msgAlgo = "algo must be merge or builtin";
const nRe = /^[0-9]{1,7}$/;

// GET /users-bun/sort?n=N&algo=merge|builtin (defaults 10000 and merge)
// generates N pseudo-random numbers and sorts them:
//   - merge: a bottom-up merge sort written by hand, the same in every
//     service, so the language does all the work.
//   - builtin: the standard Array.prototype.sort with a numeric comparator.
export function sort(url: URL): Response {
  let n = defaultN;
  const s = url.searchParams.get("n");
  if (s !== null) {
    if (!nRe.test(s) || Number(s) < 1 || Number(s) > maxN) return json({ error: msgN }, 400);
    n = Number(s);
  }
  const algo = url.searchParams.get("algo") ?? "merge";
  if (algo !== "merge" && algo !== "builtin") return json({ error: msgAlgo }, 400);
  let a = new Rng().list(n);
  if (algo === "merge") a = mergeSort(a);
  else a.sort((x, y) => x - y);
  return json({
    algo, n, first: a[0], middle: a[Math.floor(n / 2)], last: a[n - 1], sorted: isSorted(a),
  });
}

// mergeSort sorts bottom-up: it merges runs of width 1, 2, 4, ... back and
// forth between a and one buffer, and returns whichever holds the result.
export function mergeSort(a: number[]): number[] {
  const n = a.length;
  let src = a;
  let dst: number[] = new Array(n).fill(0);
  for (let width = 1; width < n; width *= 2) {
    for (let lo = 0; lo < n; lo += 2 * width) {
      const mid = Math.min(lo + width, n);
      const hi = Math.min(lo + 2 * width, n);
      let i = lo, j = mid, k = lo;
      while (i < mid && j < hi) {
        if (src[i] <= src[j]) dst[k++] = src[i++];
        else dst[k++] = src[j++];
      }
      while (i < mid) dst[k++] = src[i++];
      while (j < hi) dst[k++] = src[j++];
    }
    [src, dst] = [dst, src];
  }
  return src;
}

function isSorted(a: number[]): boolean {
  for (let i = 1; i < a.length; i++) if (a[i - 1] > a[i]) return false;
  return true;
}
