import type { Command } from "../lib/command.ts";
import { down } from "./down/index.ts";
import { history } from "./history/index.ts";
import { load } from "./load/index.ts";
import { parity } from "./parity/index.ts";
import { rerun } from "./rerun/index.ts";
import { services } from "./services/index.ts";
import { setup } from "./setup/index.ts";
import { status } from "./status/index.ts";
import { ui } from "./ui/index.ts";
import { up } from "./up/index.ts";

// Every command the CLI has, in the order help and the menu list them. A
// command that is not here does not exist.
export const commands: Command[] = [setup, up, rerun, load, history, ui, parity, services, status, down];
