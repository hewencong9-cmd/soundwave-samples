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
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0f" },
  ],
};

/** 在首屏绘制前确定主题，避免刷新时闪一下错误主题 */
const themeInitScript = `(function(){try{var k="soundwave-theme";var s=localStorage.getItem(k);var c=s==="light"||s==="dark"||s==="system"?s:"system";var d=c==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):c;var r=document.documentElement;r.dataset.theme=d;r.style.colorScheme=d;}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="bg-paper text-ink antialiased">
        <Providers>
          <ClientShell>{children}</ClientShell>
        </Providers>
      </body>
    </html>
  );
}
