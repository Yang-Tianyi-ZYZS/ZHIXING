export type ProjectWarning = { enabled: boolean; days: number };
export const defaultWarningDays = 2;
export const maxWarningDays = 365;
const key = "zhixing.ui.projectWarning";
let session: ProjectWarning | undefined;

export function validWarningDays(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= maxWarningDays;
}

export function readProjectWarning(): ProjectWarning {
  if (session) return session;
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (typeof value?.enabled === "boolean" && validWarningDays(value.days))
      return { enabled: value.enabled, days: value.days };
  } catch {
    // Private WebViews may deny access to preferences.
  }
  return { enabled: true, days: defaultWarningDays };
}

export function saveProjectWarning(value: ProjectWarning) {
  if (!validWarningDays(value.days)) return;
  session = value;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The session value still survives navigation away from the overview.
  }
}
