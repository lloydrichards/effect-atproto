import { Tooltip } from "~/components/atoms/tooltip";
import { Button } from "~/components/atoms/button";
import { Moon, Sun } from "lucide-react";
import { useEffect, useState, useRef } from "react";

export const ThemeToggle = () => {
  const [dark, setDark] = useState(false);

  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const owner = ref.current?.ownerDocument;

    const system = owner?.defaultView?.matchMedia(
      "(prefers-color-scheme: dark)",
    );

    if (!system || !owner) return undefined;

    const syncTheme = () => {
      const theme = owner.documentElement.dataset["theme"];
      setDark(theme ? theme === "dark" : system.matches);
    };

    syncTheme();
    system.addEventListener("change", syncTheme);

    return () => system.removeEventListener("change", syncTheme);
  }, []);

  const toggleTheme = () => {
    const owner = ref.current?.ownerDocument;

    if (!owner) return;

    const next = !dark;
    setDark(next);
    const theme = next ? "dark" : "light";
    owner.documentElement.dataset["theme"] = theme;

    try {
      owner.defaultView?.localStorage.setItem("docs-theme", theme);
    } catch {
      // The current page can still change themes when storage is unavailable.
    }
  };

  return (
    <Tooltip label={dark ? "Use light mode" : "Use dark mode"}>
      <Button
        variant="outline"
        size="icon"
        className="theme"
        ref={ref}
        aria-label="Dark mode"
        aria-pressed={dark}
        onClick={toggleTheme}
      >
        <Moon className="moon" aria-hidden="true" />
        <Sun className="sun" aria-hidden="true" />
      </Button>
    </Tooltip>
  );
};
