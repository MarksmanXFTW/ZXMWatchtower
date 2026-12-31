// Watchtower by marksmanx
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// The version shown on the pages: the one of package.json at the top of the project.
const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version

const daemon = 'http://127.0.0.1:40125'
export default defineConfig({ define: { __VERSION__: JSON.stringify(version) }, plugins: [react(), tailwindcss()], build: { target: 'es2022', assetsInlineLimit: 0 }, server: { port: 40126, proxy: { '/api': daemon, '/ws': { target: daemon, ws: true } } } })
