import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const ROOT = dirname(fileURLToPath(import.meta.url))

// package.json `signalk.appIcon`. The admin Webapps page loads it from public/,
// while the App Store check wants the declared path committed, so the one
// committed copy lives in assets/ and each build copies it into public/.
const APP_ICON = 'assets/pirate-chart.svg'

function copyAppIcon(): Plugin {
  return {
    name: 'copy-app-icon',
    apply: 'build',
    closeBundle() {
      const to = resolve(ROOT, 'public', APP_ICON)
      mkdirSync(dirname(to), { recursive: true })
      copyFileSync(resolve(ROOT, APP_ICON), to)
    }
  }
}

// The server serves public/ at /signalk-pirate-chart/. In dev the app is served
// from / and /plugins + /skServer are proxied to a Signal K server (SK_URL).
const SK_URL = process.env.SK_URL || 'http://localhost:3000'

export default defineConfig(({ command }) => ({
  root: 'web',
  base: command === 'build' ? '/signalk-pirate-chart/' : '/',
  plugins: [copyAppIcon()],
  build: {
    outDir: '../public',
    emptyOutDir: true,
    // pirate-mode.html is the Freeboard-SK widget; sea-monster.html and
    // compass.html are the overlays' background runtimes (src/plotterext.ts).
    rollupOptions: {
      input: {
        main: resolve(ROOT, 'web/index.html'),
        'pirate-mode': resolve(ROOT, 'web/pirate-mode.html'),
        'sea-monster': resolve(ROOT, 'web/sea-monster.html'),
        compass: resolve(ROOT, 'web/compass.html')
      }
    }
  },
  server: {
    proxy: {
      '/plugins': { target: SK_URL },
      '/skServer': { target: SK_URL },
      '/signalk': { target: SK_URL, ws: true }
    }
  }
}))
