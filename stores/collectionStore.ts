import { create } from "zustand";
import type { Sample } from "@/lib/data";
import type { BillingCycle, PlanId } from "@/lib/plans";
import type { User } from "@/lib/user";
import { readJson, removeKey, writeJson } from "@/lib/storage";
import { loadCloudFavorites, saveCloudFavorites } from "@/lib/cloudbase/db";
import { deleteUploadFile, loadUploadFile, saveUploadFile } from "@/lib/uploads-db";

export interface UploadMeta {
  title: string;
  pack: string;
  type: string;
  genre: string;
  bpm: number;
  key: string;
  tags: string[];
  price: number;
  description: string;
  imageUrl: string;
}

export interface UploadSample extends Sample {
  uploaded: true;
  audioKey: string;
  createdAt: string;
}

export interface Order {
  id: string;
  plan: PlanId;
  cycle: BillingCycle;
  amount: number;
  method: string;
  createdAt: string;
  status: "paid";
}

export interface Subscription {
  plan: PlanId;
  cycle: BillingCycle;
  startedAt: string;
  renewsAt: string;
  status: "active" | "cancelled";
}

type PersistedUpload = Omit<UploadSample, "audioUrl">;

interface UserData {
  uploads: PersistedUpload[];
  orders: Order[];
  subscription: Subscription | null;
}

interface CollectionState {
  userId: string | null;
  favorites: string[];
  packFavorites: string[];
  uploads: UploadSample[];
  orders: Order[];
  subscription: Subscription | null;
  ready: boolean;
  hydrate: (user: User | null) => Promise<void>;
  toggleFavorite: (id: string) => void;
  isFavorite: (id: string) => boolean;
  togglePackFavorite: (pack: string) => void;
  isPackFavorite: (pack: string) => boolean;
  /** 删除采样包后，立即清掉本机收藏里对该包与这些采样的引用 */
  removePackReferences: (pack: string, sampleIds: string[]) => void;
  /** 按当前采样目录清理失效收藏；用于其他用户在下次加载时自动收敛 */
  pruneMissing: (validSampleIds: ReadonlySet<string>, validPacks: ReadonlySet<string>) => void;
  addUpload: (file: File, meta: UploadMeta) => Promise<UploadSample>;
  removeUpload: (id: string) => Promise<void>;
  addOrder: (input: { plan: PlanId; cycle: BillingCycle; amount: number; method: string }) => Order;
  cancelSubscription: () => void;
}

const EMPTY_DATA: UserData = { uploads: [], orders: [], subscription: null };

const favoritesKey = (userId: string | null) => `soundwave.favorites.v2.${userId ?? "guest"}`;
const packFavoritesKey = (userId: string | null) => `soundwave.pack-favorites.v2.${userId ?? "guest"}`;
const dataKey = (userId: string) => `soundwave.user.v2.${userId}`;
const objectUrls = new Set<string>();

function makeId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
}

function revokeObjectUrls(): void {
  objectUrls.forEach((url) => URL.revokeObjectURL(url));
  objectUrls.clear();
}

function serializeUpload(upload: UploadSample): PersistedUpload {
  const rest: Record<string, unknown> = { ...upload };
  delete rest.audioUrl;
  return rest as unknown as PersistedUpload;
}

export const useCollectionStore = create<CollectionState>((set, get) => {
  const persist = () => {
    const { userId, uploads, orders, subscription } = get();
    if (!userId) return;
    const data: UserData = {
      uploads: uploads.map(serializeUpload),
      orders,
      subscription,
    };
    writeJson(dataKey(userId), data);
  };

  return {
    userId: null,
    favorites: [],
    packFavorites: [],
    uploads: [],
    orders: [],
    subscription: null,
    ready: false,

    hydrate: async (user) => {
      const userId = user?.id ?? null;
      let favorites = readJson<string[]>(favoritesKey(userId), []);
      let packFavorites = readJson<string[]>(packFavoritesKey(userId), []);

      // 把未登录时的收藏合并进账户
      if (userId) {
        const guestFavorites = readJson<string[]>(favoritesKey(null), []);
        if (guestFavorites.length > 0) {
          favorites = Array.from(new Set([...favorites, ...guestFavorites]));
          writeJson(favoritesKey(userId), favorites);
          removeKey(favoritesKey(null));
        }

        // 与账号云端收藏合并，实现换设备同步
        const cloudFavorites = await loadCloudFavorites(userId);
        if (cloudFavorites) {
          const merged = Array.from(new Set([...favorites, ...cloudFavorites]));
          if (merged.length !== cloudFavorites.length) {
            void saveCloudFavorites(userId, merged);
          }
          favorites = merged;
          writeJson(favoritesKey(userId), favorites);
        }

        // 包收藏同样把游客记录并入账户
        const guestPacks = readJson<string[]>(packFavoritesKey(null), []);
        if (guestPacks.length > 0) {
          packFavorites = Array.from(new Set([...packFavorites, ...guestPacks]));
          writeJson(packFavoritesKey(userId), packFavorites);
          removeKey(packFavoritesKey(null));
        }
      }

      let data = EMPTY_DATA;
      if (userId) data = readJson<UserData>(dataKey(userId), EMPTY_DATA);

      revokeObjectUrls();
      const uploads = (
        await Promise.all(
          data.uploads.map(async (record) => {
            try {
              const blob = await loadUploadFile(record.audioKey);
              if (!blob) return null;
              const audioUrl = URL.createObjectURL(blob);
              objectUrls.add(audioUrl);
              return { ...record, audioUrl } as UploadSample;
            } catch {
              return null;
            }
          })
        )
      ).filter((item): item is UploadSample => item !== null);

      set({
        userId,
        favorites,
        packFavorites,
        uploads,
        orders: data.orders,
        subscription: data.subscription,
        ready: true,
      });
    },

    toggleFavorite: (id) => {
      const { favorites, userId } = get();
      const next = favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id];
      writeJson(favoritesKey(userId), next);
      set({ favorites: next });
      if (userId) void saveCloudFavorites(userId, next);
    },

    isFavorite: (id) => get().favorites.includes(id),

    togglePackFavorite: (pack) => {
      const { packFavorites, userId } = get();
      const next = packFavorites.includes(pack)
        ? packFavorites.filter((item) => item !== pack)
        : [...packFavorites, pack];
      writeJson(packFavoritesKey(userId), next);
      set({ packFavorites: next });
    },

    isPackFavorite: (pack) => get().packFavorites.includes(pack),

    removePackReferences: (pack, sampleIds) => {
      const { favorites, packFavorites, userId } = get();
      const removedIds = new Set(sampleIds);
      const nextFavorites = favorites.filter((id) => !removedIds.has(id));
      const nextPackFavorites = packFavorites.filter((item) => item !== pack);

      if (nextFavorites.length !== favorites.length) {
        writeJson(favoritesKey(userId), nextFavorites);
        set({ favorites: nextFavorites });
        if (userId) void saveCloudFavorites(userId, nextFavorites);
      }
      if (nextPackFavorites.length !== packFavorites.length) {
        writeJson(packFavoritesKey(userId), nextPackFavorites);
        set({ packFavorites: nextPackFavorites });
      }
    },

    pruneMissing: (validSampleIds, validPacks) => {
      const { favorites, packFavorites, userId } = get();
      const nextFavorites = favorites.filter((id) => validSampleIds.has(id));
      const nextPackFavorites = packFavorites.filter((pack) => validPacks.has(pack));

      if (nextFavorites.length !== favorites.length) {
        writeJson(favoritesKey(userId), nextFavorites);
        set({ favorites: nextFavorites });
        if (userId) void saveCloudFavorites(userId, nextFavorites);
      }
      if (nextPackFavorites.length !== packFavorites.length) {
        writeJson(packFavoritesKey(userId), nextPackFavorites);
        set({ packFavorites: nextPackFavorites });
      }
    },

    addUpload: async (file, meta) => {
      const { userId } = get();
      if (!userId) throw new Error("请先登录后再上传");
      const id = makeId("up");
      await saveUploadFile(id, file);
      const audioUrl = URL.createObjectURL(file);
      objectUrls.add(audioUrl);

      const upload: UploadSample = {
        id,
        title: meta.title,
        pack: meta.pack,
        type: meta.type,
        genre: meta.genre,
        bpm: meta.bpm,
        key: meta.key,
        tags: meta.tags,
        length: "0:00",
        audioUrl,
        imageUrl: meta.imageUrl,
        price: meta.price,
        downloads: "0",
        description: meta.description,
        uploaded: true,
        audioKey: id,
        createdAt: new Date().toISOString(),
      };

      set({ uploads: [upload, ...get().uploads] });
      persist();
      return upload;
    },

    removeUpload: async (id) => {
      const upload = get().uploads.find((item) => item.id === id);
      if (!upload) return;
      URL.revokeObjectURL(upload.audioUrl);
      objectUrls.delete(upload.audioUrl);
      try {
        await deleteUploadFile(upload.audioKey);
      } catch {
        // 文件已被清理时忽略
      }
      set({
        uploads: get().uploads.filter((item) => item.id !== id),
        favorites: get().favorites.filter((item) => item !== id),
      });
      writeJson(favoritesKey(get().userId), get().favorites);
      persist();
    },

    addOrder: ({ plan, cycle, amount, method }) => {
      const now = new Date();
      const order: Order = {
        id: `订单-${now.getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
        plan,
        cycle,
        amount,
        method,
        createdAt: now.toISOString(),
        status: "paid",
      };
      const renewsAt = addMonths(now, cycle === "yearly" ? 12 : 1);
      set({
        orders: [order, ...get().orders],
        subscription: {
          plan,
          cycle,
          startedAt: now.toISOString(),
          renewsAt: renewsAt.toISOString(),
          status: "active",
        },
      });
      persist();
      return order;
    },

    cancelSubscription: () => {
      const { subscription } = get();
      if (!subscription) return;
      set({ subscription: { ...subscription, status: "cancelled" } });
      persist();
    },
  };
});
