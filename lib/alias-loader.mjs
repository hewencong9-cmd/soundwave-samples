import { existsSync } from "node:fs";

/** 仅用于 Node 内置测试：把 Next 的 @/ 别名映射回项目根目录，并补 .ts 扩展名。 */
const root = new URL("../", import.meta.url);

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) {
    const base = new URL(specifier.slice(2), root);
    const candidates = [
      base,
      new URL(`${base.href}.ts`),
      new URL(`${base.href}.tsx`),
      new URL(`${base.href}/index.ts`),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return next(candidate.href, context);
    }
  }
  return next(specifier, context);
}
