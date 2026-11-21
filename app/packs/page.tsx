import type { Metadata } from "next";
import { PacksPage } from "@/components/PacksPage";

export const metadata: Metadata = {
  title: "采样包 | soundwave",
  description: "围绕一种情绪与风格打造的采样包，鼓组、旋律、贝斯与纹理彼此匹配。",
};

export default function Packs() {
  return <PacksPage />;
}
