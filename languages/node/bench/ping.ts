import type { ServerResponse } from "node:http";
import { sendJSON } from "./respond.ts";

// GET /users-node/ping answers {"ok":true}: the cost of the HTTP stack alone.
export function ping(res: ServerResponse): void {
  sendJSON(res, 200, { ok: true });
}
