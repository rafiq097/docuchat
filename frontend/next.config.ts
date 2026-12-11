import type { NextConfig } from "next";

// The browser only talks to /api on this origin; Next proxies it to the backend so the session cookie stays first-party.
const backendUrl = process.env.BACKEND_URL;
if (!backendUrl)
  throw new Error("BACKEND_URL is not set. Copy .env.example to .env.local and fill it in.");

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backendUrl.replace(/\/$/, "")}/api/:path*` }];
  },
};

export default nextConfig;
