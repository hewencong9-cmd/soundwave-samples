import type { Metadata } from "next";
import { PricingPage } from "@/components/PricingPage";

export const metadata: Metadata = {
  title: "会员 | soundwave",
  description: "免费采样直接下载，会员采样在爱发电开通后下载。",
};

export default function Pricing() {
  return <PricingPage />;
}
