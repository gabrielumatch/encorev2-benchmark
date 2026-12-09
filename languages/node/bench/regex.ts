import type { ServerResponse } from "node:http";
import { sendJSON } from "./respond.ts";
import { Rng } from "./rng.ts";

// The log text every users-* service builds once, from the shared xorshift32
// sequence: about 100 KB of words, e-mail addresses and timestamps.
const WORDS = ["get", "post", "users", "orders", "error", "ok", "timeout", "user", "id", "alice", "bob", "carol"];

export function logText(): string {
  const r = new Rng();
  let text = "";
  while (text.length < 100000) {
    const n = r.next() % 4;
    if (n === 0) text += `${WORDS[r.next() % 12]}${r.next() % 1000}@example${r.next() % 50}.com `;
    else if (n === 1) text += `2026-12-${String(1 + (r.next() % 28)).padStart(2, "0")}T${r.next() % 24}:${r.next() % 60}:00Z `;
    else text += `${WORDS[r.next() % 12]} `;
  }
  return text;
}

const TEXT = logText();
const EMAIL = /[a-z]+[0-9]*@[a-z]+[0-9]*\.com/g;
const DATE = /[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{1,2}:[0-9]{1,2}:[0-9]{2}Z/g;

// GET /users-node/regex finds every e-mail address and timestamp in the log
// text with the built-in RegExp. Checksum: the sum of the match offsets.
export function regex(res: ServerResponse): void {
  let emails = 0, dates = 0, checksum = 0;
  for (const m of TEXT.matchAll(EMAIL)) {
    emails++;
    checksum += m.index;
  }
  for (const m of TEXT.matchAll(DATE)) {
    dates++;
    checksum += m.index;
  }
  sendJSON(res, 200, { bytes: TEXT.length, emails, dates, checksum });
}
