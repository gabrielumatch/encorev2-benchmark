// A usage error: bad flags or unknown names. main.ts prints it with the
// command's usage and exits 2, before anything has run.
export class UsageError extends Error {
  override name = "UsageError";
}

// A failure while running: main.ts prints the message and exits 1.
export class CliError extends Error {
  override name = "CliError";
}
