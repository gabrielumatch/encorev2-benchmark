import type { ServerResponse } from "node:http";
import { sendJSON } from "./respond.ts";

// GET /users-node/json builds 1000 objects on every request and serializes
// them: allocation and JSON encoding.
export function jsonItems(res: ServerResponse): void {
  const items = [];
  for (let i = 1; i <= 1000; i++) {
    const name = `user_${i}`;
    items.push({ id: i, username: name, email: `${name}@example.com`, active: i % 2 === 0, tags: ["alpha", "beta"] });
  }
  sendJSON(res, 200, { count: items.length, items });
}
