// bm checks this to tell the dashboard from anything else on its port.
export function GET() {
  return Response.json({ app: "bench-dashboard" });
}
