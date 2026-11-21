import type { Metadata } from "next";
import { LoginPage } from "@/components/LoginPage";

export const metadata: Metadata = {
  title: "登录 | soundwave",
  description: "登录 soundwave，保存收藏、管理上传并同步会员状态。",
};

export default function Login() {
  return <LoginPage />;
}
