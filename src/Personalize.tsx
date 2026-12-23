import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { installedFonts } from "./api";
import { tr } from "./locale";
import { I } from "./ui";

type Prefs = { family: string; scale: number; opacity: number };
const defaults: Prefs = { family: "", scale: 100, opacity: 26 };
const maxImageOpacity = 60;
const key = "zhixing.display.v1";

export function normalizeDisplay(input: Partial<Prefs> | null): Prefs {
  const range = (x: unknown, min: number, max: number, fallback: number) =>
    typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : fallback;
  return {
    family: typeof input?.family === "string" && input.family.length <= 96 ? input.family.trim() : "",
    scale: range(input?.scale, 90, 135, defaults.scale),
    opacity: range(input?.opacity, 0, maxImageOpacity, defaults.opacity),
  };
}

function initial() {
  try { return normalizeDisplay(JSON.parse(localStorage.getItem(key) || "null")); }
  catch { return defaults; }
}

// Store the chosen file as a local Blob, independent of its original drive or path.
// A transaction either replaces the whole background or keeps the previous one.
async function wallpaper(write?: Blob | null) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("zhixing.display", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("images");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction("images", write === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("images");
      const q = write === undefined ? store.get("background") :
        write ? store.put(write, "background") : store.delete("background");
      tx.oncomplete = () => resolve(write === undefined ? q.result ?? null : write);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function usePersonalization() {
  const [prefs, setPrefs] = useState(initial);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--font-scale", String(prefs.scale / 100));
    if (prefs.family) root.setProperty("--user-font", JSON.stringify(prefs.family));
    else root.removeProperty("--user-font");
    try { localStorage.setItem(key, JSON.stringify(prefs)); }
    catch { setError("外观设置未能保存，请检查本机存储空间。"); }
  }, [prefs]);
  useEffect(() => {
    let active = true;
    wallpaper().then((image) => {
      if (image && active) setUrl(URL.createObjectURL(image));
    }).catch(() => {
      if (active) setError("无法读取本机背景图片，请重新选择。");
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function changeImage(file: File | null) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (file) {
        if (!/^image\/(png|jpeg|webp|bmp|avif)$/i.test(file.type) || file.size > 20 * 1024 * 1024) {
          setError("请选择不超过 20 MB 的 JPG、PNG、WebP、BMP 或 AVIF 图片。");
          return;
        }
        const test = new Image();
        test.src = URL.createObjectURL(file);
        try { await test.decode(); }
        catch { setError("图片无法打开，请换一张。"); return; }
        finally { URL.revokeObjectURL(test.src); }
      }
      const saved = await wallpaper(file && new Blob([await file.arrayBuffer()], { type: file.type }));
      setUrl(saved ? URL.createObjectURL(saved) : "");
      if (saved && !prefs.opacity) edit({ opacity: defaults.opacity });
    } catch { setError("外观设置未能保存，请检查本机存储空间。"); }
    finally { setBusy(false); }
  }
  function edit(delta: Partial<Prefs>) {
    setPrefs((p) => normalizeDisplay({ ...p, ...delta }));
  }
  return { prefs, url, busy, error, edit, changeImage };
}

export type Personalization = ReturnType<typeof usePersonalization>;

export function Personalize({ personal }: { personal: Personalization }) {
  const { prefs, url, error, busy, edit, changeImage } = personal;
  const input = useRef<HTMLInputElement>(null);
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    let valid = true;
    installedFonts().then((names) => {
      if (valid) setFonts(names.sort((a,b) => a.localeCompare(b, document.documentElement.lang)));
    }).catch(() => {
      if (valid) setFonts(["Microsoft YaHei UI", "Microsoft YaHei", "SimSun", "KaiTi", "Segoe UI", "Yu Gothic UI"]);
    });
    return () => { valid = false; };
  }, []);
  return (
    <section className="display-options">
      <div className="between">
        <h2>{tr("字体与大小")}</h2>
        <button className="link" onClick={() => edit({family: "", scale: 100})}>
          <I name="RotateCcw" size={15}/>{tr("恢复默认字体")}
        </button>
      </div>
      <div className="font-options">
        <label>
          <span>{tr("界面字体")}</span>
          <select aria-label={tr("界面字体")} value={prefs.family}
            onChange={e => edit({family: e.target.value})}>
            <option value="">{tr("系统默认")}</option>
            {prefs.family && !fonts.includes(prefs.family) && <option>{prefs.family}</option>}
            {fonts.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="display-slider">
          <span className="between">{tr("字体大小")}<b>{prefs.scale}%</b></span>
          <input type="range" min="90" max="135" step="5" value={prefs.scale}
            aria-label={tr("字体大小")} aria-valuetext={prefs.scale + "%"}
            onChange={e => edit({scale: +e.target.value})}/>
        </label>
      </div>
      <div className="sample-line"><I name="Sun" size={20}/>{tr("今天也向前一步")}<span>Aa 0123</span></div>
      <h2>{tr("主界面背景")}</h2>
      <div className="backdrop-options">
        <button className="bg-sample" disabled={busy} onClick={() => input.current?.click()} aria-label={tr("预览和选择背景图片")}>
          {url ? <img src={url} alt="" style={{opacity:prefs.opacity/100}}/> : <I name="Plus" size={24}/>}
        </button>
        <div>
          <div className="flex">
            <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/bmp,image/avif"
              onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void changeImage(file);
              }}/>
            <button disabled={busy} className="btn small" onClick={() => input.current?.click()}>
              {tr(url ? "更换图片" : "选择图片")}
            </button>
            {url && <button className="subtle" disabled={busy} onClick={() => void changeImage(null)}>{tr("移除背景")}</button>}
          </div>
          {url && <label className="display-slider">
            <span className="between">{tr("图片不透明度")}<b>{prefs.opacity}%</b></span>
            <input aria-label={tr("图片不透明度")} type="range" min="0" max={maxImageOpacity} value={prefs.opacity}
              aria-valuetext={prefs.opacity + "%"} onChange={e=>edit({opacity: +e.target.value})}/>
          </label>}
          {url && <small>{tr("图片不透明度最高为 60%，并随主题叠加遮罩，方便阅读。")}</small>}
          <small>{tr("字体和图片仅保存在本机，不参与同步。")}</small>
        </div>
      </div>
      {error && <p role="alert" className="danger">{tr(error)}</p>}
    </section>
  );
}
