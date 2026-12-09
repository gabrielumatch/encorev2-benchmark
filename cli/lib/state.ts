import { answers } from "./http.ts";
import { green, dim } from "./log.ts";
import { discoverServices, type Service } from "./services.ts";

export interface AppState {
  up: Service[];
  down: Service[];
}

export const allUp = (s: AppState): boolean => s.down.length === 0;
export const allDown = (s: AppState): boolean => s.up.length === 0;

export async function appState(): Promise<AppState> {
  const all = discoverServices();
  const ok = await Promise.all(all.map((s) => answers(s)));
  return { up: all.filter((_, i) => ok[i]), down: all.filter((_, i) => !ok[i]) };
}

// The status line under the menu.
export function statusLine(s: AppState): string {
  if (allUp(s)) return `${green("●")} app up ${dim("·")} ${s.up.map((x) => x.id).join(" ")}`;
  if (allDown(s)) return `${dim("○ app down")}`;
  return `◐ app partly up ${dim("·")} up: ${s.up.map((x) => x.id).join(" ")} ${dim("·")} down: ${s.down.map((x) => x.id).join(" ")}`;
}
