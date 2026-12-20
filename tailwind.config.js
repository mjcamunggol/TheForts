/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Figtree', 'system-ui', '-apple-system', 'sans-serif'],
        serif: ['"Gilda Display"', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        forts: {
          navy: '#102E46',
          'navy-light': '#153B59',
          'navy-deep': '#0C2235',
          river: '#3C6E91',
          'river-deep': '#26547C',
          cream: '#F6F5F2',
          sand: '#F1EFEA',
          border: '#E6DDD0',
          gold: '#C2A06B',
          bronze: '#7A5E36',
        },
      },
    },
  },
  plugins: [],
};
