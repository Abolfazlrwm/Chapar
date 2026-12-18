// Copyright (c) 2026 Abolfazlrwm
// Themes: a light and a dark base plus six accents.

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
}

export const THEMES: Theme[] = [
  { id: "light", name: "روشن", dark: false },
  { id: "dark", name: "تیره", dark: true },
  { id: "amber", name: "کهربایی", dark: false },
  { id: "ocean", name: "اقیانوسی", dark: false },
  { id: "forest", name: "جنگلی", dark: false },
  { id: "rose", name: "گلبهی", dark: false },
  { id: "violet", name: "بنفش", dark: true },
  { id: "midnight", name: "نیمه‌شب", dark: true },
];

const KEY = "chapar2:theme";

export function currentTheme(): string {
  const saved = localStorage.getItem(KEY);
  if (saved && THEMES.some((theme) => theme.id === saved)) return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(id: string) {
  const theme = THEMES.find((item) => item.id === id) ?? THEMES[0];
  document.documentElement.dataset.theme = theme.id;
  document.documentElement.style.colorScheme = theme.dark ? "dark" : "light";
  localStorage.setItem(KEY, theme.id);
}
