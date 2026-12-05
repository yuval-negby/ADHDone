import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

// Generates the app icons in public/ from public/logo.svg:
// npx pwa-assets-generator
export default defineConfig({
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background: '#6c63ff' } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background: '#6c63ff' } },
  },
  images: ['public/logo.svg'],
})
