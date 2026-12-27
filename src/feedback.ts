type Preference = "suggestions" | "completionSound" | "taskRecognition" | `projectGantt.${string}.${string}`;
const session = new Map<Preference, boolean>();
function key(name: Preference) {
  return "zhixing.ui." + name;
}

export function readPreference(name: Preference) {
  if (session.has(name)) return session.get(name)!;
  try {
    return localStorage.getItem(key(name)) !== "off";
  } catch {
    return true;
  }
}

export function setPreference(name: Preference, enabled: boolean) {
  session.set(name, enabled);
  try {
    localStorage.setItem(key(name), enabled ? "on" : "off");
  } catch {
    // A locked WebView profile still supports session-only settings.
  }
}

export type ProjectTab = "gantt" | "list";

export function projectTab(workspaceId: string, listId: string): ProjectTab {
  return readPreference(`projectGantt.${workspaceId}.${listId}`) ? "gantt" : "list";
}

export function saveProjectTab(workspaceId: string, listId: string, tab: ProjectTab) {
  setPreference(`projectGantt.${workspaceId}.${listId}`, tab === "gantt");
}

let context: AudioContext | undefined;

export function playCompletion() {
  if (!readPreference("completionSound")) return;
  try {
    if (!context || context.state === "closed") context = new AudioContext();
    const ctx = context;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const start = ctx.currentTime;
    // One bell strike, with a short upper partial and a softer trailing tone.
    for (const [hz, amplitude, tail] of [[988, .088, .54], [2080, .023, .24]]) {
      const tone = ctx.createOscillator();
      const volume = ctx.createGain();
      tone.frequency.value = hz;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(amplitude, start + .006);
      volume.gain.exponentialRampToValueAtTime(.0001, start + tail);
      tone.connect(volume);
      volume.connect(ctx.destination);
      tone.onended = () => { tone.disconnect(); volume.disconnect(); };
      tone.start(start);
      tone.stop(start + tail + .01);
    }
  } catch {
    // Audio device availability must not affect a saved task.
  }
}
