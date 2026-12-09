import { run } from "./spawn.ts";
import type { Service } from "./services.ts";

// processPattern is what the service's process command line contains under
// `encore run`. Go and Rust run a built binary named after the service; the
// others run their runtime in the service's folder.
function processPattern(svc: Service): string {
  if (svc.lang === "go" || svc.lang === "rust") return `/${svc.name}/service-`;
  if (svc.lang === "python") return "Python main.py";
  return svc.runtime === "bun" ? "bun run index.ts" : "node index.ts";
}

async function cwdOf(pid: string): Promise<string | undefined> {
  const { stdout } = await run("lsof", ["-a", "-d", "cwd", "-p", pid, "-Fn"], { allowFail: true });
  return stdout.split("\n").find((l) => l.startsWith("n"))?.slice(1);
}

// rssMb returns the resident memory of the service's own process in MB, or
// undefined when it can't be found.
export async function rssMb(svc: Service): Promise<number | undefined> {
  const pattern = processPattern(svc);
  const { stdout } = await run("pgrep", ["-f", pattern], { allowFail: true });
  for (const pid of stdout.split("\n").filter(Boolean)) {
    // A generic command (node index.ts) must run in this service's folder.
    if (!pattern.startsWith("/") && (await cwdOf(pid)) !== svc.dir) continue;
    const ps = await run("ps", ["-o", "rss=", "-p", pid], { allowFail: true });
    const kb = Number(ps.stdout.trim());
    if (kb > 0) return Math.round(kb / 1024);
  }
  return undefined;
}
