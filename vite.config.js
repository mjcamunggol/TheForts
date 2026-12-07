import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Real Turnstile site key (public) on production builds only (Cloudflare Pages sets CF_PAGES_BRANCH);
// preview keeps Cloudflare's always-pass test key, which matches its test secret.
if (process.env.CF_PAGES_BRANCH === 'main') process.env.VITE_TURNSTILE_SITE_KEY ??= '0x4AAAAAAGkURKpQ3n4roOHh'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8788',
        changeOrigin: true,
        headers: {
          Origin: 'http://127.0.0.1:8788',
        },
      },
    },
  },
})
