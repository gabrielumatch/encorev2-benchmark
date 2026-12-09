import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // No Next.js badge in the corner: bm runs this in dev mode as a tool.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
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
