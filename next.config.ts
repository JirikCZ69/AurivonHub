import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: [
    "jirikuv-pocitac.tail876b3f.ts.net",
    "jirikuv-pocitac.tail876b3f.ts.net:3000",
    "100.88.120.13",
    "100.88.120.13:3000",
    "192.168.1.10",
    "192.168.1.10:3000",
    "192.168.0.134",
    "192.168.0.134:3000",
    "localhost",
    "localhost:3000",
    "127.0.0.1",
    "127.0.0.1:3000",
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: {
    agentUpgrade: "security",
  },
};

export default nextConfig;
