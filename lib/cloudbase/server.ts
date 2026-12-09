/**
 * 服务端 CloudBase 访问层。
 *
 * 额度、会员、订单去重都落在 CloudBase 云数据库（MongoDB 兼容）里，
 * 使用「文档 ID + 数据库事务」保证并发安全；不再回退到进程内文件存储。
 *
 * 配置：
 * - CLOUDBASE_ENV_ID / CLOUDBASE_SECRET_ID / CLOUDBASE_SECRET_KEY（推荐）
 * - 也兼容 NEXT_PUBLIC_CLOUDBASE_ENV 与云函数内置的 TENCENTCLOUD_SECRETID/KEY
 * - SOUNDWAVE_STORAGE=file 仅用于本地开发，必须显式开启
 */

export const QUOTA_COLLECTION = "sw_quota";
export const MEMBERSHIP_COLLECTION = "sw_members";
export const ORDER_COLLECTION = "sw_orders";

export type StorageMode = "cloudbase" | "file";

export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigError";
  }
}

export function isStorageConfigError(error: unknown): error is StorageConfigError {
  return error instanceof StorageConfigError;
}

interface StorageConfig {
  env: string;
  region: string;
  secretId: string;
  secretKey: string;
  sessionToken?: string;
}

function trimmed(value: string | undefined): string {
  return (value ?? "").trim();
}

function envId(): string {
  return trimmed(process.env.CLOUDBASE_ENV_ID) || trimmed(process.env.NEXT_PUBLIC_CLOUDBASE_ENV);
}

function secretId(): string {
  return trimmed(process.env.CLOUDBASE_SECRET_ID) || trimmed(process.env.TENCENTCLOUD_SECRETID);
}

function secretKey(): string {
  return trimmed(process.env.CLOUDBASE_SECRET_KEY) || trimmed(process.env.TENCENTCLOUD_SECRETKEY);
}

function sessionToken(): string {
  return trimmed(process.env.CLOUDBASE_SESSION_TOKEN) || trimmed(process.env.TENCENTCLOUD_SESSIONTOKEN);
}

function region(): string {
  return trimmed(process.env.CLOUDBASE_REGION) || trimmed(process.env.NEXT_PUBLIC_CLOUDBASE_REGION) || "ap-shanghai";
}

/** 是否具备完整的 CloudBase 服务端凭据（环境 ID + 密钥对） */
export function hasCloudbaseCredentials(): boolean {
  return Boolean(envId() && secretId() && secretKey());
}

function missingCredentials(): string[] {
  const missing: string[] = [];
  if (!envId()) missing.push("CLOUDBASE_ENV_ID（或 NEXT_PUBLIC_CLOUDBASE_ENV）");
  if (!secretId()) missing.push("CLOUDBASE_SECRET_ID");
  if (!secretKey()) missing.push("CLOUDBASE_SECRET_KEY");
  return missing;
}

function requireConfig(): StorageConfig {
  if (!hasCloudbaseCredentials()) {
    throw new StorageConfigError(
      `CloudBase 存储凭据不完整，缺少：${missingCredentials().join("、")}。` +
        "请在部署环境配置 CloudBase 数据库密钥；本地开发如需文件存储，请显式设置 SOUNDWAVE_STORAGE=file。"
    );
  }
  return {
    env: envId(),
    region: region(),
    secretId: secretId(),
    secretKey: secretKey(),
    ...(sessionToken() ? { sessionToken: sessionToken() } : {}),
  };
}

/**
 * 解析当前存储模式。
 * 只有显式设置 SOUNDWAVE_STORAGE=file 才会使用本地文件；
 * 其余情况必须提供完整 CloudBase 凭据，否则直接抛错，不做静默降级。
 */
export function resolveStorageMode(): StorageMode {
  const raw = trimmed(process.env.SOUNDWAVE_STORAGE).toLowerCase();
  if (raw === "file") return "file";
  if (raw === "cloudbase") {
    requireConfig();
    return "cloudbase";
  }
  if (raw) {
    throw new StorageConfigError(`SOUNDWAVE_STORAGE 只能是 cloudbase 或 file，当前值为「${raw}」。`);
  }
  if (hasCloudbaseCredentials()) return "cloudbase";
  throw new StorageConfigError(
    `未配置持久化存储：请设置 SOUNDWAVE_STORAGE=cloudbase，并提供 ${missingCredentials().join("、")}。` +
      "本地开发如需文件存储，请显式设置 SOUNDWAVE_STORAGE=file。"
  );
}

/** 在读取额度/会员前调用，配置缺失时立即失败 */
export function assertStorageReady(): StorageMode {
  return resolveStorageMode();
}

/** CloudBase 文档读写的最小接口，避免把 SDK 的 any 类型扩散到业务层 */
export interface DbDocumentRef {
  get(): Promise<unknown>;
  create(data: Record<string, unknown>): Promise<unknown>;
  update(data: Record<string, unknown>): Promise<unknown>;
  set(data: Record<string, unknown>): Promise<unknown>;
}

export interface DbTransaction {
  collection(name: string): { doc(id: string): DbDocumentRef };
}

export interface DbCollection {
  doc(id: string): DbDocumentRef;
  add(data: Record<string, unknown>): Promise<unknown>;
}

export interface ServerDatabase {
  collection(name: string): DbCollection;
  createCollection(name: string): Promise<unknown>;
  runTransaction<T>(handler: (transaction: DbTransaction) => Promise<T>, times?: number): Promise<T>;
}

/** 事务冲突时的重试次数（CloudBase runTransaction 仅对写冲突自动重试） */
export const TRANSACTION_RETRIES = 5;

let cachedDatabase: ServerDatabase | null = null;

interface ServerApp {
  database(): unknown;
  uploadFile(options: { cloudPath: string; fileContent: Buffer }): Promise<unknown>;
}

let cachedApp: ServerApp | null = null;

/** 懒加载 Node SDK 单例；数据库与云存储共用同一份凭据 */
function getServerApp(): ServerApp {
  const mode = resolveStorageMode();
  if (mode !== "cloudbase") {
    throw new StorageConfigError("当前为本地文件存储模式，不能访问 CloudBase。");
  }
  if (cachedApp) return cachedApp;

  const config = requireConfig();
  // 用 Node 原生 require 加载 CommonJS SDK：打包会把 createRequire 编译成 undefined，
  // 而 ESM 命名空间方式加载又会触发 SDK 的 cloudbaseConfig getter 错误，故用原生 require。
  const nodeRequire = eval("require") as NodeRequire;
  const sdk = nodeRequire("@cloudbase/node-sdk") as {
    init(options: Record<string, unknown>): ServerApp;
  };
  cachedApp = sdk.init({
    env: config.env,
    region: config.region,
    secretId: config.secretId,
    secretKey: config.secretKey,
    ...(config.sessionToken ? { sessionToken: config.sessionToken } : {}),
    timeout: 120_000,
  });
  return cachedApp;
}

/** 懒加载 Node SDK，避免构建期执行 SDK 初始化 */
export async function getServerDatabase(): Promise<ServerDatabase> {
  if (cachedDatabase) return cachedDatabase;
  cachedDatabase = getServerApp().database() as ServerDatabase;
  return cachedDatabase;
}

/** 用服务端凭据写云存储（管理员接口使用，例如备份与改写清单） */
export async function uploadCloudBuffer(cloudPath: string, content: Buffer): Promise<void> {
  await getServerApp().uploadFile({ cloudPath, fileContent: content });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function isCollectionExistsError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase();
  return message.includes("exist") || message.includes("already") || message.includes("已存在");
}

const ensuredCollections = new Map<string, Promise<void>>();

/**
 * 首次使用时创建集合（已存在则忽略）。
 * 集合名固定，避免线上手工建表遗漏导致 503。
 */
export function ensureCollection(db: ServerDatabase, name: string): Promise<void> {
  let pending = ensuredCollections.get(name);
  if (!pending) {
    pending = db.createCollection(name).then(
      () => undefined,
      (error: unknown) => {
        if (!isCollectionExistsError(error)) throw error;
      }
    );
    ensuredCollections.set(name, pending);
  }
  return pending;
}

export async function ensureStorageCollections(db: ServerDatabase): Promise<void> {
  await Promise.all([QUOTA_COLLECTION, MEMBERSHIP_COLLECTION, ORDER_COLLECTION].map((name) => ensureCollection(db, name)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 兼容不同 SDK 版本的返回结构：
 * - { data: {...} } / { data: "[...]" } / { data: [{...}] } / 直接是文档对象
 * 文档不存在时返回 null。
 */
export function toDocument(result: unknown): Record<string, unknown> | null {
  let data: unknown = result;
  if (isRecord(result) && "data" in result) data = result.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data) as unknown;
    } catch {
      return null;
    }
  }
  if (Array.isArray(data)) data = data[0];
  if (!isRecord(data)) return null;
  if (typeof data._id === "string" && data._id) return data;
  return null;
}

/** 文档不存在时部分版本会抛错，这里统一当作 null */
export async function readOptionalDocument(ref: DbDocumentRef): Promise<Record<string, unknown> | null> {
  try {
    return toDocument(await ref.get());
  } catch (error) {
    const message = errorMessage(error).toLowerCase();
    if (message.includes("not found") || message.includes("not exist") || message.includes("不存在")) {
      return null;
    }
    throw error;
  }
}
