import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it("persists task recognition independently of suggestions and completion sound", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => values.get(k),
    setItem: (k: string, v: string) => values.set(k, v),
  });
  const prefs = await import("../feedback");
  expect(prefs.readPreference("suggestions")).toBe(true);
  expect(prefs.readPreference("taskRecognition")).toBe(true);
  prefs.setPreference("taskRecognition", false);
  prefs.setPreference("suggestions", false);
  vi.resetModules();
  const again = await import("../feedback");
  expect(again.readPreference("suggestions")).toBe(false);
  expect(again.readPreference("completionSound")).toBe(true);
  expect(again.readPreference("taskRecognition")).toBe(false);
  again.setPreference("taskRecognition", true);
  vi.resetModules();
  const enabled = await import("../feedback");
  expect(enabled.readPreference("taskRecognition")).toBe(true);
  expect(enabled.readPreference("suggestions")).toBe(false);
});

it("plays one two-part chime when enabled and stays silent when disabled", async () => {
  const start = vi.fn();
  vi.stubGlobal("AudioContext", class {
    currentTime = 4;
    createOscillator() { return { frequency: {}, connect() {}, start, stop() {} }; }
    createGain() { return { connect() {}, gain: {
      setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
    } }; }
  });
  const prefs = await import("../feedback");
  prefs.setPreference("completionSound", false);
  prefs.playCompletion();
  expect(start).not.toHaveBeenCalled();
  prefs.setPreference("completionSound", true);
  prefs.playCompletion();
  expect(start.mock.calls).toEqual([[4], [4]]);
});

it("keeps working without an audio device or writable storage", async () => {
  vi.stubGlobal("AudioContext", class { constructor() { throw new Error("no audio"); } });
  const prefs = await import("../feedback");
  prefs.setPreference("suggestions", false);
  prefs.setPreference("taskRecognition", false);
  expect(prefs.readPreference("taskRecognition")).toBe(false);
  expect(prefs.readPreference("suggestions")).toBe(false);
  expect(prefs.playCompletion).not.toThrow();
});
