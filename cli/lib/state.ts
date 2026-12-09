import { probe } from "./http.ts";
import { dim, green } from "./log.ts";
import { discoverServices, type Service } from "./services.ts";

export interface AppState {
  up: Service[];
  // Running but too slow to answer, as during a load test.
  busy: Service[];
  down: Service[];
}

export const allUp = (s: AppState): boolean => s.down.length === 0;
export const allDown = (s: AppState): boolean => s.up.length === 0 && s.busy.length === 0;

export async function appState(): Promise<AppState> {
  const all = discoverServices();
  const health = await Promise.all(all.map((s) => probe(s)));
  return {
    up: all.filter((_, i) => health[i] === "up"),
    busy: all.filter((_, i) => health[i] === "busy"),
    down: all.filter((_, i) => health[i] === "down"),
  };
}

// The status line under the menu.
export function statusLine(s: AppState): string {
  const ids = (xs: Service[]) => xs.map((x) => x.id).join(" ");
  const busy = s.busy.length ? ` ${dim("·")} busy: ${ids(s.busy)}` : "";
  if (allDown(s)) return dim("○ app down");
  if (s.down.length === 0) return `${green("●")} app up ${dim("·")} ${ids(s.up)}${busy}`;
  return `◐ app partly up ${dim("·")} up: ${ids(s.up)}${busy} ${dim("·")} down: ${ids(s.down)}`;
}
