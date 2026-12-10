// True in the read-only snapshot published to GitHub Pages (BENCH_STATIC=1,
// see next.config.ts): no API, so nothing polls the app or starts runs.
export const isStatic = process.env.NEXT_PUBLIC_BENCH_STATIC === "1";

// The path the site is served under on GitHub Pages ("" locally).
export const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
