import { json } from "./respond";

// GET /users-bun/ping answers {"ok":true}: the cost of the HTTP stack alone.
export function ping(): Response {
  return json({ ok: true });
}
