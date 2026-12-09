import type { ServerResponse } from "node:http";
import { sendJSON } from "./respond.ts";
import { Rng } from "./rng.ts";

const msgAlgo = "algo must be linear, binary or hash";

// GET /users-node/search?algo=linear|binary|hash (default linear) builds a
// list and looks values up in it. The data is rebuilt on every request, and
// building it is part of the cost.
export function search(res: ServerResponse, url: URL): void {
  const algo = url.searchParams.get("algo") ?? "linear";
  const run = Object.hasOwn(searches, algo) ? searches[algo] : undefined;
  if (!run) return sendJSON(res, 400, { error: msgAlgo });
  sendJSON(res, 200, run());
}

interface SearchResult {
  algo: string;
  size: number;
  queries: number;
  found: number;
  checksum: number;
}

// linear: scans 10,000 pseudo-random numbers for each of 100 values, half
// present and half absent. Checksum: the sum of the indices found.
function searchLinear(): SearchResult {
  const size = 10000, queries = 100;
  const a = new Rng().list(size);
  const res = { algo: "linear", size, queries, found: 0, checksum: 0 };
  for (let q = 0; q < queries; q++) {
    const v = q % 2 === 0 ? a[(q * 97) % size] : 1000000 + q; // present : absent
    for (let i = 0; i < size; i++) {
      if (a[i] === v) {
        res.found++;
        res.checksum += i;
        break;
      }
    }
  }
  return res;
}

// binary: binary search, written by hand, for 10,000 pseudo-random values in
// the sorted list 0, 2, 4, ... (100,000 items). Checksum: the sum of the
// indices found.
function searchBinary(): SearchResult {
  const size = 100000, queries = 10000;
  const a: number[] = [];
  for (let i = 0; i < size; i++) a.push(i * 2);
  const r = new Rng();
  const res = { algo: "binary", size, queries, found: 0, checksum: 0 };
  for (let q = 0; q < queries; q++) {
    const v = r.next() % (size * 2);
    let lo = 0, hi = size - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (a[mid] === v) {
        res.found++;
        res.checksum += mid;
        break;
      } else if (a[mid] < v) lo = mid + 1;
      else hi = mid - 1;
    }
  }
  return res;
}

// hash: puts 100,000 pseudo-random numbers in the standard Set and looks up
// 10,000 more. Checksum: the sum of the values found.
function searchHash(): SearchResult {
  const size = 100000, queries = 10000;
  const r = new Rng();
  const set = new Set<number>();
  for (let i = 0; i < size; i++) set.add(r.next() % 1000000);
  const res = { algo: "hash", size, queries, found: 0, checksum: 0 };
  for (let q = 0; q < queries; q++) {
    const v = r.next() % 1000000;
    if (set.has(v)) {
      res.found++;
      res.checksum += v;
    }
  }
  return res;
}

const searches: Record<string, () => SearchResult> = {
  linear: searchLinear,
  binary: searchBinary,
  hash: searchHash,
};
