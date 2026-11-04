/**
 * Navigation theme for React Navigation containers, mirroring the theme CSS
 * variables in global.css. Values from prototypes/assets/color-palette.md —
 * Ocean/Deep for chrome, status colors stay semantic.
 */
export const NAV_THEME = {
  light: {
    background: "#f3f7fb",
    foreground: "#102b4d",
    card: "#ffffff",
    popover: "#ffffff",
    color: "#102b4d",
    primary: "#1565c0", // Ocean
    secondary: "#1fa9c9",
    muted: "#718198",
    accent: "#56d4ee",
    destructive: "#b93838",
    border: "#dce5ef",
    input: "#eef3f8",
    ring: "#56d4ee",
    radius: 18,
    success: "#16794a",
    warning: "#98610a",
    held: "#7352a3",
  },
  dark: {
    background: "#0b1422",
    foreground: "#e7f0fb",
    card: "#121f31",
    popover: "#121f31",
    color: "#e7f0fb",
    primary: "#2e7fe0",
    secondary: "#35c2de",
    muted: "#9aabc0",
    accent: "#8ce8f9",
    destructive: "#ff8888",
    border: "#2c3d53",
    input: "#1c2d44",
    ring: "#8ce8f9",
    radius: 18,
    success: "#69d49b",
    warning: "#f0be5a",
    held: "#c1a4f4",
  },
} as const;
