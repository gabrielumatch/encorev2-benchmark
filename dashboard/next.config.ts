import type { NextConfig } from "next";

// BENCH_STATIC=1 builds a read-only snapshot of the results for GitHub Pages
// (.github/workflows/pages.yml): plain files in out/, served under
// BENCH_BASE_PATH (the repository's name). Without it, this is the local
// dashboard `bm ui` runs, which can also start load tests.
const isStatic = process.env.BENCH_STATIC === "1";
const basePath = isStatic ? (process.env.BENCH_BASE_PATH ?? "") : "";

const nextConfig: NextConfig = {
  // No Next.js badge in the corner: bm runs this in dev mode as a tool.
  devIndicators: false,
  // A static export cannot use cache components yet, so the snapshot leaves
  // them off; the page is read once at build time anyway.
  cacheComponents: !isStatic,
  partialPrefetching: !isStatic,
  ...(isStatic && {
    output: "export",
    basePath,
    trailingSlash: true,
    // Only .tsx files are routes in the snapshot: that leaves out the API
    // routes (route.ts), which start and watch load tests on this machine.
    pageExtensions: ["tsx"],
  }),
  env: {
    NEXT_PUBLIC_BENCH_STATIC: isStatic ? "1" : "",
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
