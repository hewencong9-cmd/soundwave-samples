import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ClientShell } from "@/components/ClientShell";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "soundwave · 音乐采样社区",
  description: "专业制作人的采样目录：试听、收藏、下载免费采样，会员采样在爱发电解锁。",
  icons: {
    icon: "/icon.svg",
  },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="bg-paper text-ink antialiased">
        <Providers>
          <ClientShell>{children}</ClientShell>
        </Providers>
      </body>
    </html>
  );
}
