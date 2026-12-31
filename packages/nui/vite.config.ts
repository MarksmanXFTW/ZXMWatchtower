// Watchtower by marksmanx
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// The version shown on the pages: the one of package.json at the top of the project.
const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version

// ZexM serves the page from the resource, so every path is relative.
export default defineConfig({
  define: { __VERSION__: JSON.stringify(version) }, base: './', plugins: [react(), tailwindcss(), { name: 'plain-tags', transformIndexHtml: (html) => html.replaceAll(' crossorigin', '') }],
  build: { target: 'es2022', outDir: '../../resource/watchtower/nui', emptyOutDir: true, chunkSizeWarningLimit: 900 },
})
