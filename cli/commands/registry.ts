import type { Command } from "../lib/command.ts";
import { down } from "./down/index.ts";
import { load } from "./load/index.ts";
import { parity } from "./parity/index.ts";
import { services } from "./services/index.ts";
import { status } from "./status/index.ts";
import { up } from "./up/index.ts";

// Every command the CLI has, in the order help lists them. A command that is
// not here does not exist.
export const commands: Command[] = [services, up, status, parity, load, down];
