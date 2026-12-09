import { json } from "./respond";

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

// POST /users-bun/parse decodes a JSON array of items (the load test sends
// 1,000, about 106 KB) and checks that every item has the right types, the
// work every API does with a request body. It answers what it counted.
export async function parse(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: msgBody }, 400);
  }
  if (!Array.isArray(body) || !body.every(isItem)) return json({ error: msgBody }, 400);
  const items = body as Item[];
  let active = 0, tags = 0, scoreSum = 0;
  for (const it of items) {
    if (it.active) active++;
    tags += it.tags.length;
    scoreSum += it.score;
  }
  return json({ count: items.length, active, tags, scoreSum: Math.round(scoreSum) });
}
