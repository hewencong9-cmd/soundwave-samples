"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { useAuthStore } from "@/stores/authStore";

type Mode = "login" | "register";

export function LoginPage() {
  const router = useRouter();
  const { user, hydrated, login, requestSignUpCode, confirmSignUp, logout } = useAuthStore();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sending, setSending] = useState(false);

  const goNext = () => {
    const next = new URLSearchParams(window.location.search).get("next");
    router.push(next && next.startsWith("/") ? next : "/account");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(email, password);
        goNext();
      } else if (codeSent) {
        await confirmSignUp(code);
        goNext();
      } else {
        await requestSignUpCode(email, password);
        setCodeSent(true);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "操作失败，请稍后再试");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-[1280px] flex-col justify-start px-5 py-8 md:justify-center md:px-8">
      <div className="mb-5 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center gap-[2px] rounded-[6px] bg-[#2563eb]">
            <i className="h-2 w-[2px] rounded-full bg-[#ffffff]" />
            <i className="h-4 w-[2px] rounded-full bg-[#ffffff]" />
            <i className="h-3 w-[2px] rounded-full bg-[#ffffff]" />
            <i className="h-5 w-[2px] rounded-full bg-[#ffffff]" />
          </span>
          <span className="text-[17px] font-bold tracking-[-0.04em]">soundwave</span>
        </Link>
        <Link href="/sounds" className="text-[12px] text-[#8b8b95] transition-colors hover:text-[#0b0b0f]">
          先逛逛采样库 →</Link>
      </div>
      <div className="grid overflow-hidden rounded-[14px] border border-line bg-white lg:grid-cols-2">
        <div className="relative hidden min-h-[560px] lg:block">
          <Image src="/assets/cover-lofi.jpg" alt="深夜的唱机" fill priority sizes="50vw" className="object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 p-8 text-white">
            <p className="text-[12px] font-semibold tracking-wider text-white/55">soundwave · 采样社区</p>
            <p className="mt-3 max-w-sm text-[22px] font-semibold leading-relaxed">
              “先把声音收进来，再慢慢把它变成自己的。”</p>
            <p className="mt-3 text-[12px] text-white/55">制作人笔记 · 上海</p>
          </div>
        </div>

        <div className="flex items-center justify-center px-5 py-10 md:px-12">
          <div className="w-full max-w-sm">
            <p className="text-[12px] font-semibold tracking-wider text-coral">
              {mode === "login" ? "欢迎回来" : "加入采样社区"}
            </p>

            {user ? (
              <>
                <h1 className="mt-2 text-[30px] font-bold leading-tight">你已登录</h1>
                <p className="mt-2 text-[14px] leading-relaxed text-muted">
                  当前账户：<span className="font-semibold text-ink">{user.name}</span>
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Link href="/account" className="btn btn-coral">
                    进入我的档案
                    <ArrowRight className="size-4" />
                  </Link>
                  <button onClick={() => void logout()} className="btn btn-line">
                    退出登录</button>
                </div>
              </>
            ) : (
              <>
                <h1 className="mt-2 text-[30px] font-bold leading-tight">
                  {mode === "login" ? "回到你的声音档案" : "建立你的声音档案"}
                </h1>
                <p className="mt-2 text-[14px] leading-relaxed text-muted">
                  登录后可以保存收藏、管理上传，并同步会员状态。账户保存在云端，换设备登录也能继续使用。</p>

                <div className="mt-5 flex rounded-full bg-paper p-1">
                  {(
                    [
                      { id: "login", label: "登录" },
                      { id: "register", label: "注册" },
                    ] as { id: Mode; label: string }[]
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => {
                        setMode(tab.id);
                        setError(null);
                        setCodeSent(false);
                        setCode("");
                      }}
                      className={`flex-1 rounded-full py-2 text-[14px] font-semibold transition-colors ${
                        mode === tab.id ? "bg-coral text-[#ffffff] shadow-sm" : "text-muted"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <form onSubmit={submit} className="mt-5 space-y-3.5">
                  <label className="block">
                    <span className="text-[13px] text-muted">邮箱</span>
                    <input
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="input mt-1"
                      placeholder="请输入邮箱"
                      autoComplete="email"
                      disabled={mode === "register" && codeSent}
                      required
                    />
                  </label>

                  <label className="block">
                    <span className="text-[13px] text-muted">密码</span>
                    <input
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      className="input mt-1"
                      placeholder={mode === "register" ? "至少 8 位，含大小写/数字/符号中的三类" : "请输入密码"}
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      minLength={8}
                      disabled={mode === "register" && codeSent}
                      required
                    />
                  </label>

                  {mode === "register" && codeSent && (
                    <label className="block">
                      <span className="text-[13px] text-muted">邮箱验证码</span>
                      <input
                        value={code}
                        onChange={(event) => setCode(event.target.value)}
                        className="input mt-1"
                        placeholder="填写邮件里的 6 位验证码"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        required
                      />
                    </label>
                  )}

                  {error && <p className="rounded-[6px] bg-coral-soft px-3 py-2 text-[13px] text-coral">{error}</p>}

                  <button type="submit" disabled={submitting || !hydrated || (mode === "register" && codeSent && !code.trim())} className="btn btn-coral w-full">
                    {submitting ? <Loader2 className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}
                    {mode === "login" ? "登录" : codeSent ? "验证并创建账户" : "发送验证码"}
                  </button>
                </form>

                {mode === "register" && codeSent && (
                  <p className="mt-3 text-[12px] leading-relaxed text-muted">
                    验证码已发送到 {email}，若没收到请检查垃圾箱；也可以返回重新发送。</p>
                )}

                {mode === "login" && (
                  <p className="mt-3 text-[12px] leading-relaxed text-muted">
                    忘记密码？请通过爱发电或小红书私信管理员重置，附上注册邮箱。</p>
                )}

                <p className="mt-4 text-[12px] leading-relaxed text-muted">
                  账户由腾讯云 CloudBase 提供，密码加密存储，不会留在浏览器里。</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
