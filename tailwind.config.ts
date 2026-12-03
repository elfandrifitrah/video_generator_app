import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Fredoka"', 'ui-rounded', 'system-ui', 'sans-serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        grove: {
          50: '#f5f8f2',
          100: '#e7efe0',
          200: '#cfe0c2',
          300: '#aec99a',
          400: '#87ae6d',
          500: '#648f49',
          600: '#4c7136',
          700: '#3c592c',
          800: '#324826',
          900: '#293c21',
        },
        cream: {
          50: '#fdfbf7',
          100: '#f8f3e8',
          200: '#efe5d0',
        },
      },
    },
  },
  plugins: [],
};

export default config;
