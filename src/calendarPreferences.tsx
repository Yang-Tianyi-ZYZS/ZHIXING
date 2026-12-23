import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { holidaysFor, system } from "./lib/regional";
import { getCalendars, saveCalendars } from "./api";
import { calendarIndex, dayInfo, type UserCalendar } from "./lib/userCalendars";
import { defaultCalendars, normalizeCalendars, type Calendars } from "./lib/holidays";

const key = "zhixing.calendars.v1";
const CalendarContext = createContext<{
  calendars: Calendars;
  change: (patch: Partial<Calendars>) => void;
  persistent: boolean;
  automatic: boolean;
  follow: () => void;
  custom: UserCalendar[];
  markFor: (day: string) => ReturnType<typeof dayInfo>;
  busy: boolean;
  failed: boolean;
  retry: () => void;
  save: (data: UserCalendar[]) => Promise<void>;
}>({
  automatic: true, follow: () => {}, calendars: defaultCalendars, change: () => {}, persistent: true, custom: [],
  markFor: day => dayInfo(day, defaultCalendars, []),
  busy: false, failed: true, retry: () => {},
  save: async () => { throw new Error("暂时无法保存日历，请重试。"); },
});

function readCalendars() {
  try {
    const value = localStorage.getItem(key);
    return value ? normalizeCalendars(JSON.parse(value)) : holidaysFor(system.region);
  } catch {
    return holidaysFor(system.region);
  }
}

// A display preference on this device, independent of task data and UI language.
export function CalendarPreferences({ children }: { children: ReactNode }) {
  const [calendars, set] = useState(readCalendars);
  const [automatic, auto] = useState(() => {
    try { return localStorage.getItem(key) === null; } catch { return true; }
  });
  function follow() {
    set(holidaysFor(system.region));
    auto(true);
    try { localStorage.removeItem(key); saved(true); } catch { saved(false); }
  }
  const [persistent, saved] = useState(true);
  const [custom, update] = useState<UserCalendar[]>([]);
  const [busy, working] = useState(true);
  const [failed, error] = useState(false);
  const [read, reload] = useState(0);
  const saving = useRef(false);
  const onDay = useMemo(() => calendarIndex(custom), [custom]);
  const markFor = (day: string) => dayInfo(day, calendars, onDay(day));
  useEffect(() => {
    let active = true;
    working(true);
    getCalendars().then((data) => {
      if (active) { update(data); error(false); }
    }).catch(() => { if (active) error(true); })
      .finally(() => { if (active) working(false); });
    return () => { active = false; };
  }, [read]);
  async function save(data: UserCalendar[]) {
    if (busy || failed || saving.current) throw new Error("暂时无法保存日历，请重试。");
    saving.current = true;
    working(true);
    try {
      await saveCalendars(data);
      update(data);
    } finally {
      saving.current = false;
      working(false);
    }
  }
  function change(patch: Partial<Calendars>) {
    const next = { ...calendars, ...patch };
    auto(false);
    set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      saved(true);
    } catch {
      saved(false);
    }
  }
  return (
    <CalendarContext.Provider value={{ calendars, automatic, follow, change, persistent, custom, save, markFor, busy, failed,
      retry: () => reload((n) => n + 1) }}>
      {children}
    </CalendarContext.Provider>
  );
}

export const useCalendars = () => useContext(CalendarContext);
