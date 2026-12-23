import { system } from "./lib/regional";
import messages from "./messages.json";

type Language = "zh" | "en" | "ja";
let current: Language = "zh";
export const language = () => current;
export function setLocale(v: string) {
  if (v === "system") v = system.language;
  current = v === "en" || v === "ja" ? v : "zh";
  if (typeof document !== "undefined")
    document.documentElement.lang = current === "zh" ? "zh-CN" : current;
}
// Rust serializes AppError as a string. Match only known wrappers, keeping
// filenames and any unrecognized system details intact.
const wrapped = [
  "数据库错误：{0}", "文件系统错误：{0}", "数据格式错误：{0}", "自动备份失败：{e}",
  "无法打开知行资料库：{err}", "本机修改尚未入队，将自动重试。{e}",
  "已保存在本机。{}", "有批次未应用，已保留原数据。{e}",
] as const;

function translate(key: string, lang: 0 | 1, depth: number): string {
  const direct = (messages as Record<string, string[]>)[key]?.[lang];
  if (direct !== undefined) return direct;
  if (!key || depth >= 4) return key;
  for (const template of wrapped) {
    const prefix = template.slice(0, template.indexOf("{"));
    if (key.startsWith(prefix)) {
      const detail = translate(key.slice(prefix.length), lang, depth + 1);
      return messages[template][lang].replace(/\{\w*\}/, () => detail);
    }
  }
  const skipped = /^已跳过异常文件 (.{1,64}?)。(.+)$/su.exec(key);
  if (skipped) {
    const detail = translate(skipped[2], lang, depth + 1);
    const [before, between, after] = messages["已跳过异常文件 {}。{}"][lang].split("{}");
    return before + skipped[1] + between + detail + after;
  }
  return key;
}
export function tr(key: string): string {
  return current === "zh" ? key : translate(key, current === "en" ? 0 : 1, 0);
}
