import express from 'express'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createApi } from './api.js'

const app = express()
const port = Number(process.env.PORT ?? 4174)
const client = fileURLToPath(new URL('../../dist/', import.meta.url))

app.disable('x-powered-by')
app.use('/api', createApi())
app.use(express.static(client))
app.get('/{*path}', (_request, response) => response.sendFile(join(client, 'index.html')))
app.listen(port, process.env.HOST ?? '0.0.0.0', () => {
  console.log(`MusicMatcher disponible en http://localhost:${port}`)
})
