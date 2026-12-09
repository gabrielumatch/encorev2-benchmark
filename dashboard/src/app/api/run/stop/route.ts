import { stopRun } from "@/lib/bench";

export async function POST() {
  return stopRun() ? Response.json({ stopped: true }) : Response.json({ error: "no load test is running" }, { status: 409 });
}
