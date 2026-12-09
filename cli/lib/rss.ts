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

// servicePids are the ids of the service's own processes.
async function servicePids(svc: Service): Promise<string[]> {
  const pattern = processPattern(svc);
  const { stdout } = await run("pgrep", ["-f", pattern], { allowFail: true });
  const out: string[] = [];
  for (const pid of stdout.split("\n").filter(Boolean)) {
    // A generic command (node index.ts) must run in this service's folder.
    if (!pattern.startsWith("/") && (await cwdOf(pid)) !== svc.dir) continue;
    out.push(pid);
  }
  return out;
}

// rssMb returns the resident memory of the service's own process in MB, or
// undefined when it can't be found.
export async function rssMb(svc: Service): Promise<number | undefined> {
  for (const pid of await servicePids(svc)) {
    const ps = await run("ps", ["-o", "rss=", "-p", pid], { allowFail: true });
    const kb = Number(ps.stdout.trim());
    if (kb > 0) return Math.round(kb / 1024);
  }
  return undefined;
}

// processAddr returns the address the service's process itself listens on
// (ENCORE_LISTEN_ADDR, a port encore run picks), such as 127.0.0.1:61283, or
// undefined when it can't be found. Requests sent there skip the app port's
// proxy, which otherwise forwards every request.
export async function processAddr(svc: Service): Promise<string | undefined> {
  for (const pid of await servicePids(svc)) {
    const { stdout } = await run("lsof", ["-nP", "-a", "-p", pid, "-iTCP", "-sTCP:LISTEN", "-Fn"], { allowFail: true });
    const addrs = stdout.split("\n").filter((l) => l.startsWith("n")).map((l) => l.slice(1));
    // Our own debug listeners aside, a service listens on one address.
    const addr = addrs.find((a) => a.startsWith("127.0.0.1:") || a.startsWith("[::1]:")) ?? addrs[0];
    if (addr) return addr.replace(/^\*:/, "127.0.0.1:");
  }
  return undefined;
}
