import { loadRunning, probeApp, startRun, validateRun } from "@/lib/bench";

export async function POST(req: Request) {
  const v = validateRun(await req.json().catch(() => null));
  if ("error" in v) return Response.json({ error: v.error }, { status: 400 });
  if (loadRunning()) return Response.json({ error: "a load test is already running" }, { status: 409 });
  const app = await probeApp();
  const down = v.ok.langs.filter((l) => !app[l]);
  if (down.length) return Response.json({ error: `not answering: ${down.join(", ")}. Start the app with bm up.` }, { status: 409 });
  const pid = startRun(v.ok);
  return Response.json({ pid }, { status: 202 });
}
