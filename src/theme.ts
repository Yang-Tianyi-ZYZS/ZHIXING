export type ThemeId = "sky" | "pine" | "latte" | "iris" | "rose" | "graphite";
export type ModeId = "system" | "light" | "dark";

type Palette = {
  sidebar: string;
  content: string;
  detail: string;
  selected: string;
  primary: string;
  text: string;
  muted: string;
  buttonText: string;
};

const palettes: Record<ThemeId, { light: Palette; dark: Palette; label: string }> = {
  sky: {
    label: "晴空蓝",
    light: { sidebar: "#ECF6FF", content: "#FFFFFF", detail: "#F6FBFF", selected: "#DCEAFF", primary: "#235BE4", text: "#102B55", muted: "#375A86", buttonText: "#FFFFFF" },
    dark: { sidebar: "#141B27", content: "#1E2838", detail: "#192231", selected: "#273A56", primary: "#98B3FF", text: "#EFF3FA", muted: "#C2D2EB", buttonText: "#14171B" },
  },
  pine: {
    label: "松林绿",
    light: { sidebar: "#EAF4EF", content: "#FCFFFD", detail: "#F4FAF6", selected: "#D7EEE4", primary: "#007961", text: "#172F29", muted: "#286653", buttonText: "#FFFFFF" },
    dark: { sidebar: "#101F1C", content: "#192C26", detail: "#14241F", selected: "#213F35", primary: "#79D7B6", text: "#E8F7F0", muted: "#A4C7B9", buttonText: "#14171B" },
  },
  latte: {
    label: "奶咖棕",
    light: { sidebar: "#F6EDE0", content: "#FFFCF6", detail: "#FBF5ED", selected: "#F4E4CF", primary: "#A6541B", text: "#35271F", muted: "#705A48", buttonText: "#FFFFFF" },
    dark: { sidebar: "#221A15", content: "#34281F", detail: "#2B211B", selected: "#493629", primary: "#F3BC83", text: "#FBF1E4", muted: "#D4BCA4", buttonText: "#14171B" },
  },
  iris: {
    label: "雾藤紫",
    light: { sidebar: "#F2EFFA", content: "#FEFDFF", detail: "#F8F6FC", selected: "#ECE5FC", primary: "#6845D0", text: "#2C233F", muted: "#5C4F83", buttonText: "#FFFFFF" },
    dark: { sidebar: "#1C1829", content: "#2A233B", detail: "#221D31", selected: "#3D3156", primary: "#C5ACFF", text: "#F5F0FF", muted: "#C5B7DB", buttonText: "#14171B" },
  },
  rose: {
    label: "玫瑰粉",
    light: { sidebar: "#FBEEF3", content: "#FFFCFD", detail: "#FDF5F8", selected: "#FADEEA", primary: "#BF346B", text: "#392432", muted: "#834261", buttonText: "#FFFFFF" },
    dark: { sidebar: "#24171F", content: "#35232E", detail: "#2C1D26", selected: "#4B2D40", primary: "#FAA9CE", text: "#FDEDF5", muted: "#DBB8C9", buttonText: "#14171B" },
  },
  graphite: {
    label: "石墨灰",
    light: { sidebar: "#F0F1F2", content: "#FFFFFF", detail: "#F8F8F8", selected: "#E5E7EA", primary: "#3F4856", text: "#202328", muted: "#525965", buttonText: "#FFFFFF" },
    dark: { sidebar: "#141517", content: "#222427", detail: "#1A1C1E", selected: "#33373D", primary: "#D0D6DE", text: "#F1F3F5", muted: "#B0B8C3", buttonText: "#14171B" },
  },
};

export function themeOptions(mode: "dark" | "light") {
  return (Object.keys(palettes) as ThemeId[]).map((id) => ({
    id,
    label: palettes[id].label,
    preview: palettes[id][mode],
  }));
}

export function watchSystemMode(refresh: () => void) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", refresh);
  return () => media.removeEventListener("change", refresh);
}

export function resolveMode(mode: ModeId) {
  if (mode === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return mode;
}

export function applyAppearance(theme: ThemeId, mode: ModeId) {
  const resolved = resolveMode(mode);
  const palette = palettes[theme][resolved];
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.mode = resolved;
  root.style.setProperty("--sidebar", palette.sidebar);
  root.style.setProperty("--content", palette.content);
  root.style.setProperty("--detail", palette.detail);
  root.style.setProperty("--selected", palette.selected);
  root.style.setProperty("--primary", palette.primary);
  root.style.setProperty("--text", palette.text);
  root.style.setProperty("--muted", palette.muted);
  root.style.setProperty("--button-text", palette.buttonText);
  root.style.setProperty("--danger", resolved === "dark" ? "#FF9B8B" : "#A72921");
}

export function normalizeTheme(value: string | undefined): ThemeId {
  return value && Object.prototype.hasOwnProperty.call(palettes,value) ? (value as ThemeId) : "sky";
}

export function normalizeMode(value: string | undefined): ModeId {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}
