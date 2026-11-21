import { AdminGate } from "@/components/AdminGate";
import { AdminUpload } from "@/components/AdminUpload";
import { BulkImport } from "@/components/BulkImport";
import { isAdminRequest } from "@/lib/admin";

export const dynamic = "force-dynamic";

export default async function UploadPage() {
  if (!(await isAdminRequest())) {
    return <AdminGate />;
  }
  return (
    <>
      <BulkImport />
      <AdminUpload />
    </>
  );
}
