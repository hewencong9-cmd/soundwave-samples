import { AdminGate } from "@/components/AdminGate";
import { AdminUidCard } from "@/components/AdminUidCard";
import { AdminUpload } from "@/components/AdminUpload";
import { AdminBadge } from "@/components/AdminBadge";
import { InstrumentAdmin } from "@/components/InstrumentAdmin";
import { UnifiedUpload } from "@/components/UnifiedUpload";
import { isAdminRequest } from "@/lib/admin";

export const dynamic = "force-dynamic";

export default async function UploadPage() {
  if (!(await isAdminRequest())) {
    return <AdminGate />;
  }
  return (
    <>
      <div className="mx-auto flex max-w-[1100px] items-center gap-2 px-4 pt-4 md:px-6">
        <AdminBadge />
        <p className="text-[11px] font-semibold tracking-[0.16em] text-muted">管理员专区 · 本页及以下操作仅管理员可用</p>
      </div>
      <UnifiedUpload />
      <AdminUidCard />
      <InstrumentAdmin />
      <AdminUpload />
    </>
  );
}
