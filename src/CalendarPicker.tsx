import { useId, useLayoutEffect, useRef, useState } from "react";
import type { CalendarTarget, UserCalendar } from "./lib/userCalendars";
import { useCalendars } from "./calendarPreferences";
import { tr } from "./locale";
import { Dot, I, IconBtn } from "./ui";
import "./calendar-picker.css";

export function CalendarPicker({ manage }: { manage: (target: CalendarTarget) => void }) {
  const { calendars, change, persistent, custom, busy, save, failed, retry } = useCalendars();
  const [saveError, report] = useState("");
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const choices = [
    ["cn", tr("中国大陆放假调休"), "var(--danger)"],
    ["jp", tr("日本祝日"), "var(--violet)"],
    ["festival", tr("中国节日"), "var(--orange)"],
    ["term", tr("二十四节气"), "var(--green)"],
  ] as const;
  const count = choices.filter(([key]) => calendars[key]).length + custom.filter(c => c.visible).length;
  const total = choices.length + custom.length;
  const title = tr("显示日历");
  function close() {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  }
  async function setVisible(data: UserCalendar[]) {
    report("");
    try { await save(data); return true; }
    catch { report(tr("暂时无法保存日历，请重试。")); return false; }
  }
  async function selectAll(visible: boolean) {
    if (custom.some(c => c.visible !== visible) && !await setVisible(custom.map(c => ({...c, visible})))) return;
    change({ cn: visible, jp: visible, festival: visible, term: visible });
  }
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = button.current!;
    const popup = panel.current!;
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const x = rect.left + (rect.width - popup.offsetWidth) / 2;
      const y = rect.bottom + 7;
      popup.style.left = Math.max(8, Math.min(x, innerWidth - popup.offsetWidth - 8)) + "px";
      popup.style.top = Math.max(8, Math.min(y, innerHeight - popup.offsetHeight - 8)) + "px";
    };
    const outside = (event: Event) => {
      const node = event.target as Node;
      if (!trigger.contains(node) && !popup.contains(node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    position();
    popup.querySelector("input")?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(popup);
    observer.observe(trigger);
    window.addEventListener("resize", position);
    window.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("scroll", outside, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("scroll", outside, true);
    };
  }, [open]);

  return (
    <div className="calendar-picker">
      <button
        type="button"
        className="cp-trigger"
        ref={button}
        title={title}
        aria-label={title + " " + count + "/" + total}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            panel.current?.querySelector("input")?.focus();
          }
        }}
      >
        <I name="Layers3" size={16} />
        <span className="clip cp-title">{title}</span>
        <span className="clip cp-short">{tr("日历")}</span>
        <b>{count}/{total}</b>
        <I name={open ? "ChevronUp" : "ChevronDown"} size={14} />
      </button>
      {open && (
        <div className="cp-popup" ref={panel} role="dialog" aria-label={title} id={id}>
          <header>
            <strong>{title}</strong>
            <IconBtn label={tr("关闭")} name="X" size={15} onClick={close} />
          </header>
          {choices.map(([key, label, color]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={calendars[key]}
                onChange={(e) => change({ [key]: e.currentTarget.checked })}
              />
              <span>{label}</span>
              <Dot color={color} />
            </label>
          ))}
          {custom.length > 0 && <div className="cp-personal">
            <small>{tr("我的日历")}</small>
            {custom.map(c => <label key={c.id}>
              <input type="checkbox" checked={c.visible} disabled={busy}
                onChange={() => void setVisible(custom.map(x => x === c ? {...c, visible: !c.visible} : x))} />
              <span className="clip" title={c.name}>{c.name}</span>
              <Dot color={c.color} />
            </label>)}
          </div>}
          <footer>
            <button type="button" aria-disabled={count === total || busy}
              onClick={() => !busy && count !== total && selectAll(true)}>
              <I name="Eye" size={15} />{tr("全部显示")}
            </button>
            <button type="button" aria-disabled={!count || busy} onClick={() => !busy && count && selectAll(false)}>
              <I name="EyeOff" size={15} />{tr("全部隐藏")}
            </button>
          </footer>
          {failed ? <button className="cp-manage" onClick={retry}>{tr("日历读取失败，点击重试")}</button> :
            <button className="cp-manage" disabled={busy} onClick={() => { close(); manage({screen:"list"}); }}>
              <I name="Settings2" size={16} />{tr("日历管理")}<I name="ChevronRight" size={15} />
            </button>}
          {saveError && <small role="alert">{saveError}</small>}
          {!persistent && <small role="status">{tr("未能保存，下次打开时需重新选择。")}</small>}
        </div>
      )}
    </div>
  );
}
