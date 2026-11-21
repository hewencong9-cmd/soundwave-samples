import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountPage } from "@/components/AccountPage";

export const metadata: Metadata = {
  title: "我的账户 | soundwave",
  description: "查看你的收藏、订阅状态与会员到期时间。",
};

export default function Account() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" />}>
      <AccountPage />
    </Suspense>
  );
}
