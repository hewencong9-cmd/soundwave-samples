import type { Sample } from "@/lib/data";
import { requestDownload, type DownloadResult } from "@/lib/download-client";

/** 申请单条采样下载：服务端校验会员并扣减额度后返回签名链接 */
export function downloadSample(sample: Sample): Promise<DownloadResult> {
  return requestDownload({ kind: "sample", id: sample.id });
}
