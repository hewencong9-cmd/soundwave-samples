import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone",
  // CloudBase Node SDK 含动态 require 与可选原生依赖，交给 Node 运行时加载更稳定
  serverExternalPackages: ["@cloudbase/node-sdk"],
  outputFileTracingIncludes: {
    "/sounds": ["./data/imported-samples.json"],
    "/api/samples": ["./data/imported-samples.json"],
    "/api/download/[id]": ["./private/audio/**", "./public/audio/**", "./data/imports/audio/**"],
    "/api/download/file": ["./private/audio/**", "./public/audio/**", "./data/imports/audio/**"],
    "/api/download/token": ["./data/imported-samples.json"],
  },
  images: {
    // 管理员换封面后 imageUrl 指向云存储，需要允许 Next 图片优化器抓取
    remotePatterns: [{ protocol: "https", hostname: "**.tcb.qcloud.la" }],
  },
};

export default nextConfig;
