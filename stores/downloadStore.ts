import { create } from "zustand";
import type { Sample } from "@/lib/data";

interface DownloadGateState {
  sample: Sample | null;
  open: (sample: Sample) => void;
  close: () => void;
}

export const useDownloadGate = create<DownloadGateState>((set) => ({
  sample: null,
  open: (sample) => set({ sample }),
  close: () => set({ sample: null }),
}));
