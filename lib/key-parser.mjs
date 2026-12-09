/**
 * 调性解析（服务端登记、前端推断、清洗脚本共用）。
 *
 * 只根据单个采样自己的文件名 / 标题识别，支持：
 *   Gm / G min / Gmin / G 小调 / G minor
 *   F# / F#m / F#min / Bb / A#
 *   Key_F / KEY-F / key F / Key_F#m / Key_Fmin
 *   _F_ / _F#_（只认下划线包裹，避免把自然语言里的 A 当成调性）
 *   Cmaj / C major / Am
 * 明确排除 KICK、BPM、FANTASTiC、A cool 这类单词首字母或自然语言。
 */

/** @param {string} note @param {string} mode */
function formatKey(note, mode) {
  const matched = String(note ?? "").match(/^([a-g])([#b]?)$/i);
  const normalized = matched
    ? `${matched[1].toUpperCase()}${matched[2].toLowerCase()}`
    : String(note ?? "").trim().toUpperCase();
  const lowerMode = String(mode ?? "");
  const isMinor = /^(min|minor|m|小调)$/i.test(lowerMode);
  const isMajor = /^(maj|major|大调)$/i.test(lowerMode);
  if (normalized && (isMinor || isMajor)) return `${normalized} ${isMinor ? "小调" : "大调"}`;
  if (normalized) return normalized;
  if (isMinor) return "小调";
  if (isMajor) return "大调";
  return "";
}

/**
 * @param {string} input
 * @returns {string}
 */
export function inferKeyFromName(input) {
  const text = String(input ?? "");
  if (!text) return "";

  // 1) Key_F / KEY-F / key F / Key_F#m / Key_Fmin
  const prefixed = text.match(
    /(?:^|[^a-z0-9])key\s*[-_]?\s*([a-g])([#b]?)\s*[-_]?\s*(min|minor|maj|major|m|小调|大调)?(?=$|[^a-z])/i,
  );
  if (prefixed) return formatKey(`${prefixed[1]}${prefixed[2]}`, prefixed[3] ?? "");

  // 2) 音名 + 大小调：Gm / G min / Gmin / Dmin / F#m / F#min / Cmaj / C major / G 小调
  const withMode = text.match(
    /(?:^|[^a-z0-9])([a-g])([#b]?)\s*[-_]?\s*(min|minor|maj|major|m|小调|大调)(?=$|[^a-z])/i,
  );
  if (withMode) return formatKey(`${withMode[1]}${withMode[2]}`, withMode[3]);

  // 3) 独立升降号：F# / Bb / A#（后面允许跟数字，如 F#_120）
  const accidental = text.match(/(?:^|[^a-z0-9])([a-g])([#b])(?=$|[^a-z])/i);
  if (accidental) return formatKey(`${accidental[1]}${accidental[2]}`, "");

  // 4) 下划线包裹的单音名：_F_ / _F#_ / Kick_F_120
  //    只认下划线，避免 A cool、A-Track 这类自然语言或编号被误判
  const underscored = text.match(/_([a-g])([#b]?)_/i);
  if (underscored) return formatKey(`${underscored[1]}${underscored[2]}`, "");

  // 5) 括号里的根音：如 (A)、（F#）
  const rootOnly = text.match(/[（(]\s*([a-g])([#b]?)\s*[)）]/i);
  if (rootOnly) return formatKey(`${rootOnly[1]}${rootOnly[2]}`, "");

  // 6) 只有大小调词
  if (/小调|minor/i.test(text)) return "小调";
  if (/大调|major/i.test(text)) return "大调";
  return "";
}
