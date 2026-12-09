import type { Command } from "../../lib/command.ts";
import { step } from "../../lib/log.ts";
import { root } from "../../lib/paths.ts";
import { requireTools, run } from "../../lib/spawn.ts";
import { sessionOpen } from "../up/index.ts";
import { allDown } from "../../lib/state.ts";
import { stopDashboard } from "../../lib/dashboard.ts";

export const down: Command = {
  id: "down",
  summary: "Stop the encore run session and the dashboard (database data is kept)",
  effect: "local write",
  usage: "bm down",
  flags: {},
  examples: ["bm down"],
  menu: { label: "Stop the app", show: (s) => !allDown(s) || s.dashboard },
  async run() {
    await requireTools({ encore: "Install it from https://encore.dev/docs/install." });
    if (stopDashboard()) step("stopped the dashboard");
    if (!(await sessionOpen())) {
      step("no encore run session is open");
      return 0;
    }
    await run("encore", ["run", "stop"], { cwd: root });
    step("stopped the encore run session");
    return 0;
  },
};
