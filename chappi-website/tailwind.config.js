/** @type {import('tailwindcss').Config} */
// Values mirror the Chappi design system tokens (tokens.json). Change them there first.
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        blue: { DEFAULT: '#205FF8', deep: '#0F2E9E', tint: '#EAF0FF' },
        yellow: { DEFAULT: '#FFC702', soft: '#FFE58A' },
        ink: '#0B1640',
        cream: '#FFF7E0',
        muted: '#4F5B7D',
        line: '#DCE3F5',
        zobo: '#E8337A',
        ugu: '#1FA855',
        sky: '#38B6FF',
        jollof: '#FF7A1A',
      },
      fontFamily: {
        display: ['Poppins', '"Arial Black"', 'system-ui', 'sans-serif'],
        ui: ['Lato', '"Helvetica Neue"', 'Arial', 'sans-serif'],
      },
      borderRadius: { sm: '10px', md: '18px', lg: '32px', frame: '48px', pill: '999px' },
      boxShadow: {
        sticker: '0 8px 18px rgba(11, 22, 64, 0.22)',
        card: '0 4px 16px rgba(11, 22, 64, 0.08)',
      },
      letterSpacing: { stack: '-0.035em' },
      transitionTimingFunction: {
        settle: 'cubic-bezier(0.34, 1.45, 0.4, 1)',
        out: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
};
