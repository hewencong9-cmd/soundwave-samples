const configuredUrl = (process.env.NEXT_PUBLIC_AFDIAN_URL || "").trim();

export const AFDIAN_URL = configuredUrl;
export const AFDIAN_MEMBER_URL = (process.env.NEXT_PUBLIC_AFDIAN_MEMBER_URL || configuredUrl).trim();
export const AFDIAN_PACK_URL = (process.env.NEXT_PUBLIC_AFDIAN_PACK_URL || configuredUrl).trim();
export const AFDIAN_READY = Boolean(AFDIAN_MEMBER_URL);
