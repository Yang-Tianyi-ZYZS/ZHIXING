import { expect, it } from "vitest";
import config from "../../src-tauri/tauri.conf.json";
import capability from "../../src-tauri/capabilities/default.json";

it("keeps the packaged app and Windows setup offline", () => {
  expect(config.bundle.windows.webviewInstallMode.type).toBe("skip");
  expect(config).not.toHaveProperty("plugins.updater");
  expect(config.bundle).not.toHaveProperty("createUpdaterArtifacts", true);
  const policy = config.app.security.csp.split(";").map(part => part.trim());
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("connect-src 'self' ipc: http://ipc.localhost");
  expect(capability).not.toHaveProperty("remote");
  expect(capability.permissions.some(p => /^(updater|http|websocket):/.test(p))).toBe(false);
});
