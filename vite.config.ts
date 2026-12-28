import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const MEDIA_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

function serveBuiltinMediaPlugin() {
  const mediaRoot = path.resolve(__dirname, 'resources', 'media')
  return {
    name: 'karo-builtin-media',
    configureServer(server: { middlewares: { use: (fn: (req: any, res: any, next: () => void) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/builtin-media/')) return next()
        const rel = decodeURIComponent(req.url.slice('/builtin-media/'.length).split('?')[0])
        const resolved = path.resolve(mediaRoot, rel)
        if (!resolved.startsWith(mediaRoot + path.sep) || !fs.existsSync(resolved)) {
          res.statusCode = 404
          res.end('Not Found')
          return
        }
        const ext = path.extname(resolved).toLowerCase()
        res.setHeader('Content-Type', MEDIA_MIME[ext] || 'application/octet-stream')
        res.setHeader('Accept-Ranges', 'bytes')
        fs.createReadStream(resolved).pipe(res)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), serveBuiltinMediaPlugin()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
