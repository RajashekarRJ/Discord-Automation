import type { Config } from "tailwindcss";

const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  darkMode: ["class", '[data-theme="dark"]'],
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      borderRadius: {
        DEFAULT: "6px", sm: "4px", md: "6px", lg: "8px", xl: "12px", "2xl": "14px", "3xl": "18px",
      },
      colors: {
        // Surfaces
        bg: token("bg"),
        sidebar: token("sidebar"),
        card: token("card"),
        surface: token("surface"),
        field: token("field"),
        input: token("input"),
        hover: token("hover"),
        line: token("line"),
        track: token("track"),
        // Text
        fg: token("fg"),
        muted: token("muted"),
        subtle: token("subtle"),
        // Accent and semantics. Legacy names (cyan, violet, orange) map onto the warm palette.
        brand: { DEFAULT: token("accent"), hover: token("accent-hover") },
        onbrand: token("on-accent"),
        cyan: token("info"),
        violet: token("plum"),
        ok: token("ok"),
        warn: token("warn"),
        danger: token("danger"),
        orange: token("orange"),
      },
      fontFamily: {
        sans: ["ui-sans-serif", "-apple-system", "BlinkMacSystemFont", '"Segoe UI Variable Text"', '"Segoe UI"', "Inter", "Roboto", '"Helvetica Neue"', "Arial", "sans-serif"],
        serif: ['"Iowan Old Style"', '"Palatino Linotype"', "Palatino", "Georgia", "Cambria", '"Times New Roman"', "ui-serif", "serif"],
        mono: ["ui-monospace", '"SF Mono"', '"Cascadia Code"', "Consolas", "Menlo", "monospace"],
      },
      fontSize: {
        "2xs": ["11px", "16px"],
        xs: ["12px", "17px"],
        sm: ["14px", "21px"],
        base: ["15px", "24px"],
      },
      boxShadow: {
        pop: "0 1px 2px rgb(var(--shadow) / 0.06), 0 10px 32px -8px rgb(var(--shadow) / 0.18)",
        soft: "0 1px 2px rgb(var(--shadow) / 0.05)",
      },
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "pop-in": { from: { opacity: "0", transform: "translate(-50%, calc(-50% + 6px)) scale(.985)" }, to: { opacity: "1", transform: "translate(-50%, -50%) scale(1)" } },
        "drawer-in": { from: { transform: "translateX(24px)", opacity: "0" }, to: { transform: "translateX(0)", opacity: "1" } },
        "nav-in": { from: { transform: "translateX(-16px)", opacity: "0" }, to: { transform: "translateX(0)", opacity: "1" } },
        "menu-in": { from: { opacity: "0", transform: "translateY(-4px)" }, to: { opacity: "1", transform: "translateY(0)" } },
      },
      animation: {
        "fade-in": "fade-in .16s ease-out",
        "pop-in": "pop-in .18s cubic-bezier(.2,.8,.2,1)",
        "drawer-in": "drawer-in .22s cubic-bezier(.2,.8,.2,1)",
        "nav-in": "nav-in .2s cubic-bezier(.2,.8,.2,1)",
        "menu-in": "menu-in .14s ease-out",
      },
    },
  },
  plugins: [],
};
export default config;
