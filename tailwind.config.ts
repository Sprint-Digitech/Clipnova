import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "#0B0F17",
        surface: {
          50: "#1E2738",
          100: "#182030",
          200: "#141A28",
          300: "#101622",
          DEFAULT: "#101622",
        },
        border: {
          subtle: "#1B2436",
          DEFAULT: "#232F46",
          strong: "#324362",
        },
        primary: {
          DEFAULT: "#00F5D4",
          hover: "#00DBBD",
          foreground: "#05131A",
        },
        accent: {
          cyan: "#00F5D4",
          teal: "#06B6D4",
          yellow: "#FACC15",
          purple: "#A855F7",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        display: ["Outfit", "Montserrat", "sans-serif"],
        impact: ["Bebas Neue", "Anton", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 20px -5px rgba(0, 245, 212, 0.4)",
        card: "0 4px 20px -2px rgba(0, 0, 0, 0.5)",
      },
    },
  },
  plugins: [],
};

export default config;
