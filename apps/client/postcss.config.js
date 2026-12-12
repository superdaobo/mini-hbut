import tailwind from '@tailwindcss/postcss'
import autoprefixer from 'autoprefixer'
import darkPreset from './scripts/lib/dark-preset.mjs'

export default {
  plugins: [tailwind(), autoprefixer(), darkPreset],
}
