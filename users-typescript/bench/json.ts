import { json } from "./respond";

// GET /users-typescript/json builds 1000 objects on every request and
// serializes them: allocation and JSON encoding.
export function jsonItems(): Response {
  const items = [];
  for (let i = 1; i <= 1000; i++) {
    const name = `user_${i}`;
    items.push({ id: i, username: name, email: `${name}@example.com`, active: i % 2 === 0, tags: ["alpha", "beta"] });
  }
  return json({ count: items.length, items });
}
