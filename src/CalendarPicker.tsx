import { useId, useLayoutEffect, useRef, useState } from "react";
import type { CalendarTarget, UserCalendar } from "./lib/userCalendars";
import { useCalendars } from "./calendarPreferences";
import { tr } from "./locale";
import { Dot, I, IconBtn } from "./ui";
import "./calendar-picker.css";

export function CalendarPicker({ manage, settings }: { settings: () => void; manage: (target: CalendarTarget) => void }) {
  const { custom, busy, save, failed, retry } = useCalendars();
  const [saveError, report] = useState("");
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const count = custom.filter(c => c.visible).length;
  const total = custom.length;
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
    popup.querySelector<HTMLElement>("input, .cp-manage")?.focus({ preventScroll: true });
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
            panel.current?.querySelector<HTMLElement>("input, .cp-manage")?.focus();
          }
        }}
      >
        <I name="Layers3" size={16} />
        <span className="clip cp-title">{title}</span>
        <span className="clip cp-short">{tr("日历")}</span>
        {total > 0 && <b>{count}/{total}</b>}
        <I name={open ? "ChevronUp" : "ChevronDown"} size={14} />
      </button>
      {open && (
        <div className="cp-popup" ref={panel} role="dialog" aria-label={title} id={id}>
          <header>
            <strong>{title}</strong>
            <IconBtn label={tr("关闭")} name="X" size={15} onClick={close} />
          </header>
          <button className="cp-manage" onClick={() => { close(); settings(); }}>
            <I name="Settings2" size={16} />{tr("日历与时间格式")}<I name="ChevronRight" size={15} />
          </button>
          {custom.length > 0 && <div className="cp-personal">
            <small>{tr("我的日历")}</small>
            {custom.map(c => <label key={c.id}>
              <input type="checkbox" checked={c.visible} disabled={busy}
                onChange={() => void setVisible(custom.map(x => x === c ? {...c, visible: !c.visible} : x))} />
              <span className="clip" title={c.name}>{c.name}</span>
              <Dot color={c.color} />
            </label>)}
          </div>}
          {total > 0 && <footer>
            <button type="button" aria-disabled={count === total || busy}
              onClick={() => !busy && count !== total && selectAll(true)}>
              <I name="Eye" size={15} />{tr("全部显示")}
            </button>
            <button type="button" aria-disabled={!count || busy} onClick={() => !busy && count && selectAll(false)}>
              <I name="EyeOff" size={15} />{tr("全部隐藏")}
            </button>
          </footer>}
          {failed ? <button className="cp-manage" onClick={retry}>{tr("日历读取失败，点击重试")}</button> :
            <button className="cp-manage" disabled={busy} onClick={() => { close(); manage({screen:"list"}); }}>
              <I name="Settings2" size={16} />{tr("日历管理")}<I name="ChevronRight" size={15} />
            </button>}
          {saveError && <small role="alert">{saveError}</small>}
        </div>
      )}
    </div>
  );
}
