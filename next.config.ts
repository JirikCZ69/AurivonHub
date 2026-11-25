import type { NextConfig } from "next";

// Next.js vkládá vlastní skripty do stránky, proto 'unsafe-inline'; ostatní zdroje jsou zavřené (nic se neposílá ani nenačítá odjinud).
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob:",
  "connect-src 'self' blob:",
  "worker-src 'self' blob:",
  "frame-src 'self'", "frame-ancestors 'self'", "form-action 'self'", "base-uri 'self'", "object-src 'none'",
].join('; ');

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
          { key: 'Content-Security-Policy', value: CSP },
          // Fotoaparát a mikrofon Hub používá přes nahrávání souborů; studio značí pedálem, nic víc nepotřebuje.
          { key: 'Permissions-Policy', value: 'geolocation=(), payment=(), usb=(), browsing-topics=()' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          // Jen u spojení přes HTTPS (track.aurivon.cz); přes HTTP ho prohlížeč ignoruje.
          { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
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
