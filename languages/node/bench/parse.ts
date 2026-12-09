import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJSON } from "./respond.ts";

const msgBody = "body must be a JSON array of items with id, name, email, active, score and tags";

interface Item {
  id: number;
  name: string;
  email: string;
  active: boolean;
  score: number;
  tags: string[];
}

// isItem checks one decoded value field by field: TypeScript's types are
// erased, so this is the validation.
function isItem(v: unknown): v is Item {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    Number.isInteger(o.id) &&
    typeof o.name === "string" &&
    typeof o.email === "string" &&
    typeof o.active === "boolean" &&
    typeof o.score === "number" &&
    Array.isArray(o.tags) &&
    o.tags.every((t) => typeof t === "string")
  );
}

// POST /users-node/parse decodes a JSON array of items (the load test sends
// 1,000, about 106 KB) and checks that every item has the right types, the
// work every API does with a request body. It answers what it counted.
export async function parse(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return sendJSON(res, 400, { error: msgBody });
  }
  if (!Array.isArray(body) || !body.every(isItem)) return sendJSON(res, 400, { error: msgBody });
  const items = body as Item[];
  let active = 0, tags = 0, scoreSum = 0;
  for (const it of items) {
    if (it.active) active++;
    tags += it.tags.length;
    scoreSum += it.score;
  }
  sendJSON(res, 200, { count: items.length, active, tags, scoreSum: Math.round(scoreSum) });
}
