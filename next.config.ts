import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  // next/image se nepoužívá; optimalizátor by jen stahoval adresy z parametru.
  images: { unoptimized: true },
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
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Cizí stránka nesmí Hub ani schválení nabídky vložit do rámu (clickjacking).
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'" },
        ],
      },
      {
        // Adresa obsahuje tajný token zákazníka: neposílat dál a neindexovat.
        source: '/track/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/track.html',
        destination: 'http://127.0.0.1:8085/track.html',
      },
      {
        source: '/index.html',
        destination: 'http://127.0.0.1:8085/index.html',
      },
      {
        source: '/web',
        destination: 'http://127.0.0.1:8085/index.html',
      },
      {
        source: '/assets/:path*',
        destination: 'http://127.0.0.1:8085/assets/:path*',
      },
    ];
  },
};

export default nextConfig;
