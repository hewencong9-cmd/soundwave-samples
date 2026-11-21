import type { Metadata } from "next";
import { FavoritesPage } from "@/components/FavoritesPage";

export const metadata: Metadata = {
  title: "我的收藏 | soundwave",
  description: "查看你在 soundwave 收藏的采样与循环。",
};

export default function Favorites() {
  return <FavoritesPage />;
}
