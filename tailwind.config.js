/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: [
    "./app/**/*.{js,jsx,ts,tsx}",
    "./components/**/*.{js,jsx,ts,tsx}",
    "./lib/**/*.{js,jsx,ts,tsx}",
  ],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        border: "var(--color-border)",
        input: "var(--color-bg-input)",
        ring: "var(--color-ring)",
        background: "var(--color-background)",
        foreground: "var(--color-foreground)",
        primary: {
          DEFAULT: "var(--color-primary)",
          soft: "var(--color-primary-soft)",
          foreground: "var(--color-primary-foreground)",
        },
        secondary: {
          DEFAULT: "var(--color-secondary)",
          foreground: "var(--color-secondary-foreground)",
        },
        // Brand tokens from prototypes/assets/color-palette.md
        accent: "var(--color-accent)",
        deep: "var(--color-deep)",
        muted: "var(--color-muted)",
        "muted-foreground": "var(--color-muted)",
        card: "var(--color-card)",
        popover: "var(--color-card)",
        "surface-2": "var(--color-surface-2)",
        "surface-3": "var(--color-surface-3)",
        // Semantic status tokens (separate from brand colors)
        success: {
          DEFAULT: "var(--color-success)",
          soft: "var(--color-success-bg)",
        },
        warning: {
          DEFAULT: "var(--color-warning)",
          soft: "var(--color-warning-bg)",
        },
        destructive: {
          DEFAULT: "var(--color-destructive)",
          soft: "var(--color-destructive-bg)",
        },
        held: {
          DEFAULT: "var(--color-held)",
          soft: "var(--color-held-bg)",
        },
      },
      borderRadius: {
        radius: "var(--radius)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
