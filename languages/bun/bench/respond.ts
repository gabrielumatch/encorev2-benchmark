// Shared by the benchmark endpoints in this folder, one file each. Every
// users-* service implements them with the same behavior and output.
export const json = (body: unknown, status = 200): Response => Response.json(body, { status });
