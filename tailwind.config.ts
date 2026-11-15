import type { Config } from "tailwindcss";

/**
 * Brand palette: Midnight Black #08090B, Pure White #F5F3EF, Vibrant Golden Yellow #FFC900.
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
        // Midnight Black surfaces, darkest (page) to lightest (raised cards)
        ink: {
          DEFAULT: "#08090B",
          950: "#08090B",
          900: "#0E0F12",
          800: "#141519",
          700: "#1B1C21",
          600: "#26272D",
          500: "#34353C",
        },
        // Pure White text
        paper: {
          DEFAULT: "#F5F3EF",
          muted: "#CFCBC2",
        },
        // Vibrant Golden Yellow accent (400 is the brand colour)
        gold: {
          50: "#FFFAE5",
          100: "#FFF3BF",
          200: "#FFE680",
          300: "#FFD633",
          400: "#FFC900",
          500: "#E6B500",
          600: "#B38D00",
          700: "#806500",
          800: "#4D3C00",
          900: "#332800",
          950: "#1A1400",
        },
        background: "#08090B",
        primary: {
          DEFAULT: "#FFC900",
          hover: "#FFD633",
          foreground: "#08090B",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        display: ["Outfit", "Montserrat", "sans-serif"],
        impact: ["Bebas Neue", "Anton", "sans-serif"],
      },
      boxShadow: {
        glow: "0 0 20px -6px rgba(255, 201, 0, 0.45)",
        card: "0 4px 20px -2px rgba(0, 0, 0, 0.6)",
      },
    },
  },
  plugins: [],
};

export default config;
