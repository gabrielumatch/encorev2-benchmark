import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { directUrl } from "./http.ts";
import { root, stateDir } from "./paths.ts";
import type { Service } from "./services.ts";
import { run } from "./spawn.ts";

// The CRUD tests run against the same 100 users in every language,
// bm_seed_000 to bm_seed_099, created once and kept: crud:read reads the
// first, crud:list lists them, and crud:update renames ten of them.
export const SEED_USERS = 100;

interface User {
  id: number;
  username: string;
}

// seedUsers makes sure the service has at least 100 users, creating the
// missing seeds (10 at a time; each costs a bcrypt hash), and returns the ids
// of the first 100, the ones its list returns.
export async function seedUsers(svc: Service): Promise<number[]> {
  const list = async () => (await (await fetch(directUrl(svc, "users"))).json()) as User[];
  let users = await list();
  if (users.length < SEED_USERS) {
    const names = Array.from({ length: SEED_USERS }, (_, i) => `bm_seed_${String(i).padStart(3, "0")}`);
    for (let i = 0; i < names.length; i += 10) {
      await Promise.all(
        names.slice(i, i + 10).map(async (username) => {
          const res = await fetch(directUrl(svc, "users"), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username, password: "benchpass1" }),
          });
          if (res.status !== 201 && res.status !== 409) throw new Error(`${svc.id}: creating ${username} answered ${res.status}`);
          await res.arrayBuffer();
        }),
      );
    }
    users = await list();
  }
  if (users.length === 0) throw new Error(`${svc.id}: no users to test against`);
  return users.map((u) => u.id);
}

// loadgenBinary builds cli/loadgen into .bench/ when it is missing or older
// than its source, and returns its path.
export async function loadgenBinary(): Promise<string> {
  const src = join(root, "cli", "loadgen");
  const bin = join(stateDir, "loadgen");
  const newer = (() => {
    try {
      return statSync(join(src, "main.go")).mtimeMs > statSync(bin).mtimeMs;
    } catch {
      return true;
    }
  })();
  if (newer) {
    mkdirSync(stateDir, { recursive: true });
    await run("go", ["build", "-o", bin, "."], { cwd: src });
  }
  return bin;
}
