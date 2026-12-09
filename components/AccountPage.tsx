"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Check, Heart, Loader2, Pause, Play, Trash2, Upload } from "lucide-react";
import { samples } from "@/lib/data";
import { toEnglishGenre } from "@/lib/genres";
import { getPlanByAfdianId } from "@/lib/plans";
import { AFDIAN_MEMBER_URL } from "@/lib/afdian";
import { useAuthStore } from "@/stores/authStore";
import { useMembershipStore } from "@/stores/membershipStore";
import { useCollectionStore } from "@/stores/collectionStore";
import { usePlayerStore } from "@/stores/playerStore";
import { SoundCard } from "@/components/SoundCard";
import { QuotaCard } from "@/components/QuotaCard";
import { SiteFooter } from "@/components/SiteFooter";
import { AdminBadge } from "@/components/AdminBadge";
import { useAdmin } from "@/lib/useAdmin";

type Tab = "favorites" | "uploads" | "billing";

const tabs: { id: Tab; label: string }[] = [
  { id: "favorites", label: "收藏" },
  { id: "uploads", label: "我的上传" },
  { id: "billing", label: "订阅与订单" },
];

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" });
}

export function AccountPage() {
  const searchParams = useSearchParams();
  const { user, hydrated, changePassword, updateNickname, logout } = useAuthStore();
  const admin = useAdmin();
  const visibleTabs = tabs.filter((item) => item.id !== "uploads" || admin);
  const requestedTab = searchParams.get("tab");
  const tab: Tab = visibleTabs.some((item) => item.id === requestedTab) ? (requestedTab as Tab) : "favorites";

  const { favorites, uploads, removeUpload } = useCollectionStore();
  const { member, planId, expiresAt, refresh } = useMembershipStore();
  const memberPlan = getPlanByAfdianId(planId);
  const { currentSound, isPlaying, setPlaylist, setCurrentSound, setIsPlaying } = usePlayerStore();

  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [newlyUploaded, setNewlyUploaded] = useState(searchParams.get("new") === "1");
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [pwdMessage, setPwdMessage] = useState<string | null>(null);
  const [pwdOk, setPwdOk] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [nick, setNick] = useState("");
  const [nickMessage, setNickMessage] = useState<string | null>(null);
  const [nickBusy, setNickBusy] = useState(false);

  useEffect(() => {
    if (user) setNick(user.name);
  }, [user?.id, user?.name]);

  const submitNickname = async (event: React.FormEvent) => {
    event.preventDefault();
    setNickMessage(null);
    setNickBusy(true);
    try {
      await updateNickname(nick);
      setNickMessage("昵称已更新");
    } catch (caught) {
      setNickMessage(caught instanceof Error ? caught.message : "修改失败，请稍后再试");
    } finally {
      setNickBusy(false);
    }
  };

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPwdMessage(null);
    setPwdOk(false);
    setPwdBusy(true);
    try {
      await changePassword(oldPwd, newPwd);
      setPwdOk(true);
      setPwdMessage("密码已修改，下次请用新密码登录。");
      setOldPwd("");
      setNewPwd("");
    } catch (caught) {
      setPwdMessage(caught instanceof Error ? caught.message : "修改失败，请稍后再试");
    } finally {
      setPwdBusy(false);
    }
  };

  const allSamples = useMemo(() => [...uploads, ...samples], [uploads]);
  const favoriteSamples = useMemo(
    () => allSamples.filter((sample) => favorites.includes(sample.id)),
    [allSamples, favorites]
  );

  if (!hydrated) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center pt-10">
        <Loader2 className="size-5 animate-spin text-muted" />
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <div className="mx-auto max-w-[900px] px-5 pb-16 pt-5 md:px-8">
          <div className="rounded-[14px] border border-line bg-card p-7 text-center md:p-12">
            <p className="text-[13px] font-semibold tracking-wider text-accent-ink">我的档案</p>
            <h1 className="mt-2 text-[30px] font-bold leading-tight md:text-[34px]">登录后查看你的档案</h1>
            <p className="mx-auto mt-2 max-w-md text-[14px] leading-relaxed text-muted">
              收藏、下载与订阅记录都会保存在你的账户下。登录后，未登录时收藏的声音也会自动合并进来。</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link href="/login?next=%2Faccount" className="btn btn-coral">
                登录或注册                <ArrowRight className="size-4" />
              </Link>
              <Link href="/sounds" className="btn btn-line">
                浏览采样库</Link>
            </div>
          </div>
        </div>
        <SiteFooter />
      </>
    );
  }

  return (
    <div className="bg-app">
      <div className="mx-auto max-w-[1280px] px-5 pb-16 pt-5 md:px-8">
        <p className="text-[13px] font-semibold tracking-wider text-accent-ink">我的档案</p>

        <div className="mt-3 rounded-[14px] border border-line bg-card p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-coral text-[22px] font-bold text-white">
                {user.name.slice(0, 1)}
              </span>
              <div>
                <h1 className="text-[26px] font-bold leading-tight md:text-[30px]">{user.name}</h1>
                {user.email && <p className="mt-0.5 text-[13px] text-muted">{user.email}</p>}
                <div className="mt-0.5 flex items-center gap-3">
                  <p className="text-[12px] text-muted">加入于 {formatDate(user.createdAt)}</p>
                  <button onClick={() => void logout()} className="text-[12px] font-semibold text-accent-ink hover:underline">
                    退出登录</button>
                </div>
              </div>
            </div>

            <div className="flex gap-6">
              <div>
                <p className="text-[22px] font-bold leading-none">{favorites.length}</p>
                <p className="mt-1 text-[12px] text-muted">收藏</p>
              </div>
              {admin && (
                <div>
                  <p className="text-[22px] font-bold leading-none">{uploads.length}</p>
                  <p className="mt-1 flex items-center gap-1 text-[12px] text-muted">
                    上传
                    <AdminBadge />
                  </p>
                </div>
              )}
              <div>
                <p className="text-[22px] font-bold leading-none">{member ? memberPlan?.name ?? "会员" : "—"}</p>
                <p className="mt-1 text-[12px] text-muted">当前方案</p>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line pt-3">
            {visibleTabs.map((item) => (
              <Link
                key={item.id}
                href={`/account?tab=${item.id}`}
                className={`rounded-full px-3.5 py-2 text-[11.5px] font-semibold transition-colors ${
                  tab === item.id ? "bg-coral text-white" : "bg-paper text-ink-soft hover:text-ink"
                }`}
              >
                {item.id === "uploads" && <AdminBadge className="mr-1" />}
                {item.label}
                {item.id === "favorites" && <span className="ml-1 text-[11px] opacity-65">{favorites.length}</span>}
                {item.id === "uploads" && <span className="ml-1 text-[11px] opacity-65">{uploads.length}</span>}
              </Link>
            ))}
          </div>
        </div>

        {admin && newlyUploaded && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-[10px] border-l-2 border-coral bg-coral-soft px-4 py-2.5">
            <p className="flex items-center gap-2 text-[13px] text-ink-soft">
              <Check className="size-4 text-accent-ink" />
              采样已保存，并已出现在采样库中。</p>
            <button onClick={() => setNewlyUploaded(false)} className="text-[12px] text-muted hover:text-ink">
              关闭
            </button>
          </div>
        )}

        {tab === "favorites" && (
          <div className="mt-5">
            {favoriteSamples.length > 0 ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[13px] text-muted">共 {favoriteSamples.length} 条收藏</p>
                  <button
                    onClick={() => {
                      setPlaylist(favoriteSamples);
                      setCurrentSound(favoriteSamples[0]);
                    }}
                    className="flex items-center gap-1.5 text-[13px] font-semibold text-ink hover:text-accent-ink"
                  >
                    <Play className="size-3.5" fill="currentColor" />
                    播放收藏
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {favoriteSamples.map((sample) => (
                    <SoundCard key={sample.id} sample={sample} playlist={favoriteSamples} />
                  ))}
                </div>
              </>
            ) : (
              <div className="rounded-[14px] border border-dashed border-line bg-card py-16 text-center">
                <Heart className="mx-auto size-6 text-muted" />
                <p className="mt-3 text-[18px] font-semibold">还没有收藏任何声音</p>
                <p className="mt-1 text-[13px] text-muted">在采样卡片右下角点一下心形，它就会留在这里。</p>
                <Link href="/sounds" className="btn btn-line mt-5">浏览采样库</Link>
              </div>
            )}
          </div>
        )}

        {tab === "uploads" && (
          <div className="mt-5">
            {uploads.length > 0 ? (
              <div className="overflow-hidden rounded-[14px] border border-line bg-card">
                {uploads.map((upload) => {
                  const active = currentSound?.id === upload.id;
                  return (
                    <div key={upload.id} className="flex flex-wrap items-center gap-3 border-b border-line p-3 last:border-b-0">
                      <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-[10px] bg-paper">
                        <Image src={upload.imageUrl ?? "/assets/cover-lofi.jpg"} alt={upload.title} fill sizes="56px" className="object-cover" />
                      </div>
                      <div className="min-w-0 flex-1 basis-40">
                        <p className="truncate text-[15px] font-semibold">{upload.title}</p>
                        <p className="mt-0.5 truncate text-[12px] text-muted">
                          {upload.pack} · {toEnglishGenre(upload.genre) || "—"} · 每分钟 {upload.bpm} 拍 · {upload.type}
                        </p>
                      </div>
                      <div className="ml-auto flex items-center gap-2.5">
                        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-ink">
                          {upload.free ? "免费" : "会员"}
                        </span>
                        <button
                          onClick={() => {
                            if (active) {
                              setIsPlaying(!isPlaying);
                              return;
                            }
                            setPlaylist(uploads);
                            setCurrentSound(upload);
                          }}
                          aria-label={active && isPlaying ? "暂停" : "试听"}
                          className="flex h-8 w-8 items-center justify-center rounded-full border border-line hover:border-ink"
                        >
                          {active && isPlaying ? <Pause className="size-3.5" fill="currentColor" /> : <Play className="ml-0.5 size-3.5" fill="currentColor" />}
                        </button>

                        {confirmDelete === upload.id ? (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={async () => {
                                if (active) {
                                  setCurrentSound(null);
                                  setIsPlaying(false);
                                }
                                await removeUpload(upload.id);
                                setConfirmDelete(null);
                              }}
                              className="text-[12px] font-semibold text-accent-ink"
                            >
                              确认删除
                            </button>
                            <button onClick={() => setConfirmDelete(null)} className="text-[12px] text-muted">取消</button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmDelete(upload.id)}
                            aria-label="删除上传（仅管理员可用）"
                            title="仅管理员可用"
                            className="relative flex h-8 w-8 items-center justify-center rounded-full border border-line text-muted hover:border-coral hover:text-accent-ink"
                          >
                            <AdminBadge className="absolute -right-1.5 -top-1.5" />
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-[14px] border border-dashed border-line bg-card py-16 text-center">
                <Upload className="mx-auto size-6 text-muted" />
                <p className="mt-3 text-[18px] font-semibold">还没有上传采样</p>
                <p className="mt-1 text-[13px] text-muted">上传一段声音，它会出现在采样库和这里。</p>
                <Link href="/upload" title="仅管理员可用" className="btn btn-coral mt-5">
                  <AdminBadge className="mr-1" />
                  上传采样
                </Link>
              </div>
            )}
          </div>
        )}

        {tab === "billing" && (
          <div className="mt-5 grid gap-3.5 lg:grid-cols-[360px_1fr]">
            <div className="min-w-0">
              <p className="mb-2 text-[12px] text-muted">当前订阅</p>
              {member ? (
                <div className="rounded-[14px] border border-line bg-card p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-[22px] font-bold">{memberPlan?.name ?? "会员"}</h2>
                      <p className="mt-0.5 text-[12px] text-muted">全库试听，每月 45 次下载，已下载永久可用</p>
                    </div>
                    <span className="rounded-full bg-coral-soft px-2 py-1 text-[11px] font-semibold text-accent-ink">生效中</span>
                  </div>
                  <dl className="mt-4 space-y-2 border-t border-line pt-3 text-[13px]">
                    <div className="flex justify-between"><dt className="text-muted">有效期至</dt><dd>{expiresAt ? formatDate(expiresAt) : "—"}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">付款方式</dt><dd>爱发电</dd></div>
                  </dl>
                  <button onClick={() => void refresh()} className="mt-3 text-[12px] text-muted underline">刷新会员状态</button>
                </div>
              ) : (
                <div className="rounded-[14px] border border-dashed border-line bg-card p-5">
                  <p className="text-[18px] font-semibold">目前没有生效中的订阅</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">订阅后全库试听、每月 45 次下载，已下载的采样永久可用。</p>
                  <Link href="/pricing" className="btn btn-coral mt-4 !h-9 !text-[13px]">查看方案</Link>
                </div>
              )}

              <p className="mb-2 mt-4 text-[12px] text-muted">下载额度</p>
              <QuotaCard />
            </div>

            <div className="min-w-0">
              <p className="mb-2 text-[12px] text-muted">订单与续费</p>
              <div className="rounded-[14px] border border-line bg-card p-4 text-[13px] leading-relaxed text-ink-soft">
                <p>会员订单、发票与续费都在爱发电管理，本站不保存你的支付信息。</p>
                <p className="mt-2">付款成功后回到本站会自动解锁；登录同一账号后，换设备也会跟随。</p>
                <a href={AFDIAN_MEMBER_URL} target="_blank" rel="noreferrer" className="btn btn-line mt-3 !h-9 !text-[13px]">
                  去爱发电查看订单
                </a>
              </div>

              <p className="mb-2 mt-4 text-[12px] text-muted">个人资料</p>
              <form onSubmit={submitNickname} className="mb-3 space-y-2 rounded-[14px] border border-line bg-card p-4">
                <label className="block">
                  <span className="text-[12px] text-muted">昵称</span>
                  <input
                    value={nick}
                    onChange={(event) => setNick(event.target.value)}
                    className="input mt-1 !h-9 !text-[13px]"
                    placeholder="2–20 个字符"
                    maxLength={20}
                    required
                  />
                </label>
                {nickMessage && <p className="text-[12px] leading-relaxed text-accent-ink">{nickMessage}</p>}
                <button type="submit" disabled={nickBusy || nick.trim() === user.name} className="btn btn-line !h-9 w-full !text-[13px] disabled:opacity-40">
                  {nickBusy ? "保存中…" : "保存昵称"}
                </button>
              </form>

              <p className="mb-2 mt-4 text-[12px] text-muted">账号安全</p>
              <form onSubmit={submitPassword} className="space-y-2 rounded-[14px] border border-line bg-card p-4">
                <label className="block">
                  <span className="text-[12px] text-muted">当前密码</span>
                  <input
                    type="password"
                    value={oldPwd}
                    onChange={(event) => setOldPwd(event.target.value)}
                    className="input mt-1 !h-9 !text-[13px]"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-[12px] text-muted">新密码</span>
                  <input
                    type="password"
                    value={newPwd}
                    onChange={(event) => setNewPwd(event.target.value)}
                    className="input mt-1 !h-9 !text-[13px]"
                    placeholder="至少 8 位，含大小写/数字/符号中的三类"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </label>
                {pwdMessage && (
                  <p className={`text-[12px] leading-relaxed ${pwdOk ? "text-accent-ink" : "text-accent-ink"}`}>{pwdMessage}</p>
                )}
                <button type="submit" disabled={pwdBusy} className="btn btn-line !h-9 w-full !text-[13px]">
                  {pwdBusy ? "提交中…" : "修改密码"}
                </button>
                <p className="text-[11px] leading-relaxed text-muted">忘记密码时，可由管理员在后台重置。</p>
              </form>
            </div>
          </div>
        )}
      </div>

      <SiteFooter />
    </div>
  );
}
