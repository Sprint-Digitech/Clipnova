import type { Config } from "tailwindcss";

/**
 * Brand palette (light theme): Warm Ivory #F3EEE8 surfaces, Deep Teal Green #17645F text,
 * Coral Orange #FF6845 accents.
 */
const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Warm Ivory surfaces: 950 = video stage (deepest), 900 = page, 800 = panels,
        // 700 = raised cards, 600/500 = borders and tracks, 400 = Deep Teal fill
        ink: {
          DEFAULT: "#F3EEE8",
          950: "#EAE3D9",
          900: "#F3EEE8",
          800: "#F8F4EF",
          700: "#FFFDFA",
          600: "#E3DBD0",
          500: "#D2C7B8",
          400: "#17645F",
        },
        // Deep Teal text
        paper: {
          DEFAULT: "#17645F",
          muted: "#4A817C",
        },
        // Text/icons that sit on coral or teal fills
        cream: "#FFFDFA",
        // Coral Orange accent (400 is the brand colour)
        coral: {
          50: "#FFF1ED",
          100: "#FFDDD3",
          200: "#FFBBA8",
          300: "#FF8F70",
          400: "#FF6845",
          500: "#F04E29",
          600: "#C73A1A",
          700: "#962B13",
          800: "#5E1B0C",
          900: "#3D1208",
          950: "#200904",
        },
        background: "#F3EEE8",
        primary: {
          DEFAULT: "#FF6845",
          hover: "#FF8F70",
          foreground: "#FFFDFA",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        display: ["Outfit", "Montserrat", "sans-serif"],
        impact: ["Bebas Neue", "Anton", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 20px -6px rgba(255, 104, 69, 0.5)",
        card: "0 4px 20px -2px rgba(23, 100, 95, 0.15)",
      },
    },
  },
  plugins: [],
};

export default config;
