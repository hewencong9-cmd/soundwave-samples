/** 调性解析统一入口：与 bpm.ts 并列，服务端登记、前端推断、清洗脚本共用同一份实现 */
import { inferKeyFromName as infer } from "./key-parser.mjs";

export function inferKeyFromName(name: string): string {
  return infer(String(name ?? ""));
}
