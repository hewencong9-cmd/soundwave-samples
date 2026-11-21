import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
  outputFileTracingIncludes: {
    "/api/download/[id]": ["./private/audio/**"],
  },
};

export default nextConfig;
