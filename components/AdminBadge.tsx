import { ShieldCheck } from "lucide-react";

/**
 * 统一的管理员视觉标识：一枚小尺寸盾牌。
 * 只做视觉提示，不参与任何权限判断。
 * 颜色全部引用现有主题令牌，亮色 / 暗色都可读。
 */
export function AdminBadge({ className = "" }: { className?: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        title="仅管理员可用"
        className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-accent-line bg-card align-middle text-accent-ink ${className}`}
      >
        <ShieldCheck className="size-2.5" strokeWidth={2.4} />
      </span>
      <span className="sr-only">（仅管理员可用）</span>
    </>
  );
}
