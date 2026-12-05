import react from '@vitejs/plugin-react'
import express from 'express'
import { defineConfig, loadEnv } from 'vite'
import { createApi } from './server/api.js'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: 'musicmatcher-api',
      configureServer(server) {
        const config = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
        const app = express()
        app.disable('x-powered-by')
        app.use('/api', createApi(config))
        server.middlewares.use(app)
      },
    },
  ],
}))
