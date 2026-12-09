import type { ServerResponse } from "node:http";
import { sendJSON } from "./respond.ts";

const defaultN = 50000;
const maxN = 1000000;
const msgN = "n must be an integer from 1 to 1000000";
const nRe = /^[0-9]{1,7}$/;

// GET /users-node/cpu?n=N (default 50000) answers with the number of primes
// up to N, counted by trial division: raw CPU work in the language.
export function cpu(res: ServerResponse, url: URL): void {
  let n = defaultN;
  const s = url.searchParams.get("n");
  if (s !== null) {
    if (!nRe.test(s) || Number(s) < 1 || Number(s) > maxN) return sendJSON(res, 400, { error: msgN });
    n = Number(s);
  }
  sendJSON(res, 200, { n, primes: countPrimes(n) });
}

function countPrimes(n: number): number {
  let count = 0;
  for (let i = 2; i <= n; i++) if (isPrime(i)) count++;
  return count;
}

function isPrime(i: number): boolean {
  if (i % 2 === 0) return i === 2;
  for (let d = 3; d * d <= i; d += 2) if (i % d === 0) return false;
  return true;
}
