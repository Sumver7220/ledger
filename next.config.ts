import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  distDir: process.env.LEDGER_TEST_DIST_DIR || ".next",
  allowedDevOrigins: ["192.168.*.*"],
  cacheComponents: true,
  partialPrefetching: true,
  devIndicators: process.env.LEDGER_TEST ? false : undefined,
  experimental: {
    agentUpgrade: "security",
  },
};

export default nextConfig;
