import type { Sample } from "@/lib/data";

/** 触发浏览器下载。真实项目应改为服务端鉴权后的临时下载地址。 */
export function downloadSample(sample: Sample): void {
  const link = document.createElement("a");
  link.href = sample.audioUrl;
  link.download = `${sample.title}.wav`;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}
