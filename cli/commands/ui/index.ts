import type { Command } from "../../lib/command.ts";
import { step } from "../../lib/log.ts";
import { dashboardUp, dashboardUrl, ensureDashboardDeps, openInBrowser, startDashboard } from "../../lib/dashboard.ts";
import { waitForDashboard } from "../up/index.ts";

// ui opens the dashboard in the browser, starting it first if `bm up` did not.
export const ui: Command = {
  id: "ui",
  summary: `Open the results dashboard in the browser (${dashboardUrl}); start it if it is not running`,
  effect: "local write",
  usage: "bm ui [--no-open]",
  flags: {
    "no-open": { type: "boolean", description: "Only make sure it is running; print the URL" },
  },
  examples: ["bm ui", "bm ui --no-open"],
  menu: { label: "Open the dashboard in the browser", show: (s) => s.dashboard },
  async run(values) {
    if (!(await dashboardUp())) {
      await ensureDashboardDeps();
      startDashboard();
      step("started the dashboard");
      await waitForDashboard(60);
    }
    if (!values["no-open"]) openInBrowser(dashboardUrl);
    step(`dashboard at ${dashboardUrl}`);
    return 0;
  },
};
