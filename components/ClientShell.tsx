"use client";

import { AppPlayer } from "@/components/AppPlayer";
import { DownloadGate } from "@/components/DownloadGate";
import { SpliceShell } from "@/components/SpliceShell";
import { usePlayerStore } from "@/stores/playerStore";

export function ClientShell({ children }: { children: React.ReactNode }) {
  const currentSound = usePlayerStore((state) => state.currentSound);

  return (
    <div className={currentSound ? "pb-[calc(var(--player-height)+84px)] lg:pb-[calc(var(--player-height)+1.25rem)]" : ""}>
      <SpliceShell>{children}</SpliceShell>
      <AppPlayer />
      <DownloadGate />
    </div>
  );
}
