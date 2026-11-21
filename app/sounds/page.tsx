import type { Metadata } from "next";
import { SpliceBrowser } from "@/components/SpliceBrowser";

export const metadata: Metadata = {
  title: "采样库 | soundwave",
  description: "按流派、类型与速度浏览专业制作人的采样与循环。",
};

export default function SoundsPage() {
  return <SpliceBrowser />;
}
