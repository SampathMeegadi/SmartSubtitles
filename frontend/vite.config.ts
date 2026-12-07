/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// NOTE: no API keys here any more — the Gemini key lives only on the backend.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'SmartSubtitles',
        short_name: 'SmartSubs',
        description: 'Transcribe, romanize, translate and re-voice speech in any language.',
        theme_color: '#4f46e5',
        background_color: '#0f172a',
        display: 'standalone',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,wasm}'],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024, // onnxruntime wasm
        navigateFallbackDenylist: [/^\/api/],
        runtimeCaching: [
          {
            // Whisper model weights from Hugging Face: cache forever so offline mode works after first use
            urlPattern: /^https:\/\/(huggingface\.co|cdn-lfs.*\.hf\.co|.*\.huggingface\.co)\/.*/,
            handler: 'CacheFirst',
            options: { cacheName: 'whisper-models', expiration: { maxEntries: 50 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
    }),
  ],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:8000', changeOrigin: true } },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
