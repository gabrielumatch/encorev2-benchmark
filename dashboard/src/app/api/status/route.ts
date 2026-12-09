import { connection } from "next/server";
import { loadRunning, probeApp, readLive } from "@/lib/bench";

// The load test's progress, and which services answer. While a load test
// runs the services are not probed, so the dashboard adds no requests.
export async function GET() {
  await connection();
  const live = readLive();
  const running = loadRunning() || live?.status === "running";
  return Response.json({ live, running, app: running ? null : await probeApp() });
}
