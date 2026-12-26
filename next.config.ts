import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite ships WASM and pg uses native bindings: load both from node_modules instead of bundling them.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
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
