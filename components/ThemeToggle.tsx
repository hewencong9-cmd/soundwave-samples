"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import {
  applyTheme,
  readThemeChoice,
  THEME_STORAGE_KEY,
  themeChoices,
  type ThemeChoice,
} from "@/lib/theme";

const icons = {
  dark: Moon,
  light: Sun,
  system: Monitor,
} as const;

export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>("system");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 首屏由内联脚本定好主题，这里只同步当前选择并监听系统变化
  useEffect(() => {
    const stored = readThemeChoice();
    setChoice(stored);
    applyTheme(stored);

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (readThemeChoice() === "system") applyTheme("system");
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (next: ThemeChoice) => {
    setChoice(next);
    setOpen(false);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // 隐私模式下写不进去也不影响本次切换
    }
    applyTheme(next);
  };

  const Icon = icons[choice];

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="切换主题"
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-8 w-8 items-center justify-center rounded-[6px] text-mid transition-colors hover:bg-subtle-2 hover:text-ink"
      >
        <Icon className="size-4" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="主题"
          className="absolute right-0 top-full z-50 mt-2 w-[132px] rounded-[10px] border border-menu-line bg-menu p-1 shadow-[0_18px_45px_rgba(9,9,14,0.28)]"
        >
          {themeChoices.map((item) => {
            const selected = choice === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => choose(item.value)}
                className={`flex h-9 w-full items-center justify-between gap-2 rounded-[6px] px-2.5 text-left text-[12px] transition-colors ${
                  selected
                    ? "bg-menu-hover font-semibold text-menu-text-strong"
                    : "text-menu-text hover:bg-menu-hover hover:text-menu-text-strong"
                }`}
              >
                <span>{item.label}</span>
                {selected && <Check className="size-3.5 shrink-0 text-accent-ink" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
