import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { AdminGate } from "@/components/AdminGate";
import { AdminBadge } from "@/components/AdminBadge";
import { isAdminRequest } from "@/lib/admin";

export const dynamic = "force-dynamic";

const RULE_TEXT = `{
  "read": true,
  "write": "auth.uid == '这里替换成你的管理员 UID'"
}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-[10px] border border-line bg-card p-4 md:p-5">
      <h2 className="text-[15px] font-bold tracking-[-0.02em] text-ink">{title}</h2>
      <div className="mt-2 space-y-2 text-[12.5px] leading-relaxed text-soft">{children}</div>
    </section>
  );
}

export default async function UploadGuidePage() {
  if (!(await isAdminRequest())) return <AdminGate />;

  return (
    <main className="mx-auto max-w-[860px] px-4 py-8 md:px-6">
      <Link
        href="/upload"
        title="仅管理员可用"
        className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent-ink hover:underline"
      >
        <ArrowLeft className="size-3.5" />
        <AdminBadge />
        返回上传页
      </Link>
      <div className="mt-3 flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
          <ShieldCheck className="size-5" />
        </span>
        <div>
          <h1 className="text-[24px] font-bold leading-tight tracking-[-0.03em]">
            云存储直传配置说明
            <AdminBadge className="ml-1" />
          </h1>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            只需要在云开发控制台粘贴一次安全规则。规则的作用是：所有人可以读取采样文件，只有你的管理员账号可以写入。
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-4">
        <Section title="1. 先复制你的管理员 UID">
          <p>
            回到 <Link href="/upload" className="font-semibold text-accent-ink underline">上传页</Link>，在「我的管理员 UID」卡片点「复制我的 UID」。
          </p>
          <p className="rounded-[6px] bg-app p-2 text-[11.5px] text-muted">
            如果卡片显示的是邮箱而不是一串 uid，说明登录状态里没有读到 uid：退出后重新登录管理员账号，再打开上传页。
          </p>
        </Section>

        <Section title="2. 进入存储安全规则">
          <ol className="list-decimal space-y-1 pl-5">
            <li>打开云开发控制台（https://tcb.cloud.tencent.com），登录后选择本站使用的环境。</li>
            <li>左侧菜单进入「存储」。</li>
            <li>切到「权限设置」页签，找到「安全规则」或「自定义安全规则」。</li>
            <li>把默认的「所有用户不可读写」改成自定义规则，粘贴下面的内容并保存。</li>
          </ol>
          <p className="rounded-[6px] bg-app p-2 text-[11.5px] text-muted">
            控制台不同版本的按钮文字可能是「安全规则」「权限设置」「自定义安全规则」，位置都在「存储」下面。
          </p>
        </Section>

        <Section title="3. 规则原文">
          <pre className="overflow-auto rounded-[8px] bg-code p-3 text-[12px] leading-relaxed text-code-text">{RULE_TEXT}</pre>
          <ul className="list-disc space-y-1 pl-5 text-[12px]">
            <li>
              把 <code className="rounded bg-subtle-2 px-1 py-0.5 text-[11px]">这里替换成你的管理员 UID</code> 整段替换成上一步复制的 uid，
              保留两侧的单引号。
            </li>
            <li>
              <code className="rounded bg-subtle-2 px-1 py-0.5 text-[11px]">read: true</code> 表示采样文件公开可读，播放器和登记接口都要靠它读取云端对象。
            </li>
            <li>
              <code className="rounded bg-subtle-2 px-1 py-0.5 text-[11px]">write</code> 里的 uid 必须和登录账号完全一致；换账号或换环境后要一起改。
            </li>
            <li>规则里不要出现 SecretId、SecretKey 等任何密钥，这里只需要 uid。</li>
          </ul>
        </Section>

        <Section title="4. 粘贴后怎么验证生效">
          <ol className="list-decimal space-y-1 pl-5">
            <li>保存规则后回到上传页，刷新一次页面。</li>
            <li>选 1 个很小的音频文件，填一个包名，点「开始上传」。</li>
            <li>列表里的文件变成绿色对勾，说明写入权限已经生效。</li>
            <li>提示已登记后，刷新采样库能看到这条采样，说明读取权限也生效了。</li>
            <li>还可以到控制台「存储」里确认文件出现在 samples/audio/&lt;slug&gt;/ 目录下。</li>
          </ol>
        </Section>

        <Section title="5. 常见报错含义">
          <dl className="space-y-2">
            {[
              ["存储未就绪", "规则还没粘贴、uid 不一致、登录过期，或本站域名不在云存储安全域名里。直传不可用时会自动改用逐文件上传；超过 9.5MB 的文件仍需要先按上面步骤修好直传。"],
              ["permission denied / 403 / Forbidden", "写权限被拒绝。多数是 uid 填错，或规则保存后没有生效；重新复制 uid 并保存规则。"],
              ["网络错误 / Failed to fetch / CORS", "当前站点域名没有被云存储放行。到云开发控制台 → 环境 → 安全配置 → WEB 安全域名，把本站域名加进去。"],
              ["401 / 没有管理员权限", "管理员登录已失效。退出后重新登录，再打开上传页。"],
              ["文件路径不符合规范", "上传时的目录 slug 和登记时的 slug 不一致。不要在上传过程中改 slug，重新选文件再传一次。"],
              ["云端对象不可访问", "读权限没有开放。检查规则里 read 是否为 true。"],
              ["云端对象类型或大小不一致", "云端对象没有完整写入或类型不对。删掉这条重试，或重新上传这个文件。"],
              ["HTTP 413", "逐文件上传的单个文件超过 9.5MB。压缩或拆分这个文件，或者按上面步骤修好云存储直传后重试。"],
            ].map(([name, meaning]) => (
              <div key={name} className="rounded-[6px] border border-line-soft bg-subtle-soft p-2.5">
                <dt className="text-[12px] font-semibold text-ink">{name}</dt>
                <dd className="mt-0.5 text-[11.5px] text-mid">{meaning}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section title="6. 数据保存说明">
          <p className="rounded-[6px] border border-success-line bg-success-soft p-2.5 text-[11.5px] leading-relaxed text-success-ink">
            直传到云存储的音频和封面不会因为重新部署丢失；采样清单也已搬到云存储
            <code className="mx-1 rounded bg-card/70 px-1 py-0.5 text-[11px]">samples/manifest.json</code>
            （公开读、仅管理员可写），登记后重新部署依然保留。云端清单缺失时会自动回退到构建期打包的清单。
          </p>
        </Section>
      </div>
    </main>
  );
}
