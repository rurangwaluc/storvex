import { useEffect, useMemo, useState } from "react";
import { storage } from "../lib/storage";

const LIGHT = "light";
const DARK = "dark";

function getInitialTheme() {
  if (typeof window === "undefined") {
    return LIGHT;
  }

  const saved = storage.getTheme();

  if (saved === LIGHT || saved === DARK) {
    return saved;
  }

  if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    return DARK;
  }

  return LIGHT;
}

export function useTheme() {
  const [theme, setTheme] = useState(null);

  useEffect(() => {
    if (theme === null) return;

    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.classList.toggle("dark", theme === DARK);
    document.documentElement.style.colorScheme = theme;
    storage.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    const initialTheme = getInitialTheme();
    document.documentElement.setAttribute("data-theme", initialTheme);
    document.documentElement.classList.toggle(
      "dark",
      initialTheme === DARK,
    );
    document.documentElement.style.colorScheme = initialTheme;
    storage.setTheme(initialTheme);
    setTheme(initialTheme);
  }, []);

  return useMemo(
    () => ({
      theme: theme ?? LIGHT,
      isDark: theme === DARK,
      setTheme,
      toggleTheme() {
        setTheme((current) => ((current ?? getInitialTheme()) === DARK ? LIGHT : DARK));
      },
    }),
    [theme],
  );
}
