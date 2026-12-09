import { json } from "./respond";

// GET /users-typescript/ping answers {"ok":true}: the cost of the HTTP stack alone.
export function ping(): Response {
  return json({ ok: true });
}
