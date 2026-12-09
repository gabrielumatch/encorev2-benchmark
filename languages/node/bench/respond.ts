// Shared by the benchmark endpoints in this folder, one file each. Every
// users-* service implements them with the same behavior and output.
import type { ServerResponse } from "node:http";

export function sendJSON(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(data),
  });
  res.end(data);
}
