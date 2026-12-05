import express from 'express'
import type { ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { deezerIdPattern, itunesIdPattern, lastFmId, MAX_TRACKS, uniqueTracks } from '../shared/music.js'
import type { Track } from '../shared/music.js'
import { createProviders, mbidPattern } from './providers.js'
import type { ProviderConfig } from './providers.js'
import { DiscoveryUnavailableError } from './discovery.js'
import { generateLive } from './recommend.js'
import { createMediaLookup } from './media.js'

const text = z.string().trim().min(1).max(180)
const querySchema = z.object({ title: text, artist: text.optional() })
const seedSchema = querySchema.extend({
  id: z.string().max(800),
  artist: text,
  duration: z.number().int().positive().max(7200).optional(),
  version: z.string().trim().max(250).optional(),
}).refine(seed => mbidPattern.test(seed.id) || itunesIdPattern.test(seed.id)
  || deezerIdPattern.test(seed.id) || seed.id === lastFmId(seed))
const generationSchema = z.object({
  seeds: z.array(seedSchema).min(1).max(MAX_TRACKS),
  focus: z.enum(['general', 'rhythm', 'sound']),
  limit: z.number().int().min(1).max(MAX_TRACKS),
})
const resolveSchema = z.object({ queries: z.array(querySchema).min(1).max(MAX_TRACKS) })

export function createApi(config: ProviderConfig = process.env, fetcher: typeof fetch = fetch) {
  const api = express.Router()
  const providers = createProviders(config, fetcher)
  const lookupMedia = createMediaLookup(fetcher, config.LASTFM_API_KEY ? providers.album : async () => undefined)
  const tempoEnabled = Boolean(config.GETSONGBPM_API_KEY?.trim())
  let activeGenerations = 0
  api.use(express.json({ limit: '64kb' }))

  api.get('/status', (_request, response) => {
    response.json({ liveEnabled: true, tempoEnabled })
  })

  api.get('/tracks', async (request, response) => {
    const query = text.safeParse(request.query.q)
    if (!query.success || query.data.length < 2) return response.json({ tracks: [] })
    try {
      const tracks = await providers.search(query.data, () => !response.destroyed)
      if (!response.destroyed) response.json({ tracks })
    } catch {
      if (!response.destroyed) response.status(503).json({ error: 'Los proveedores de búsqueda no respondieron. Inténtalo de nuevo.' })
    }
  })

  api.post('/media', async (request, response) => {
    const track = seedSchema.safeParse(request.body)
    if (!track.success) return response.status(400).json({ error: 'La grabación no es válida.' })
    try {
      response.json({ media: await lookupMedia(track.data) })
    } catch {
      response.status(503).json({ error: 'La portada y la preescucha no se pudieron consultar.' })
    }
  })

  api.post('/resolve', async (request, response) => {
    const payload = resolveSchema.safeParse(request.body)
    if (!payload.success) return response.status(400).json({ error: 'Introduce entre 1 y 50 canciones válidas.' })
    const { queries } = payload.data
    const resolved = await providers.resolve(queries)
    response.json({
      tracks: uniqueTracks(resolved.filter((track): track is Track => Boolean(track))),
      unresolved: queries.filter((_, index) => !resolved[index]),
    })
  })

  api.post('/generate', async (request, response) => {
    const payload = generationSchema.safeParse(request.body)
    if (!payload.success) return response.status(400).json({ error: 'Revisa la selección y el tamaño de la playlist.' })
    if (activeGenerations >= 3) return response.status(429).json({ error: 'Hay varias búsquedas en curso. Prueba de nuevo en un momento.' })

    const { seeds, focus, limit } = payload.data
    const selected = uniqueTracks(seeds.map(seed => ({
      ...seed, id: seed.id.toLowerCase(),
      sources: [deezerIdPattern.test(seed.id) ? 'Deezer' : itunesIdPattern.test(seed.id) ? 'iTunes'
        : mbidPattern.test(seed.id) ? 'MusicBrainz' : 'Last.fm'],
    })))
    activeGenerations++
    try {
      response.json(await generateLive(providers, selected, focus, limit, tempoEnabled))
    } catch (error) {
      if (!(error instanceof DiscoveryUnavailableError)) throw error
      response.status(503).json({ error: error.message })
    } finally {
      activeGenerations--
    }
  })

  api.use((_request, response) => response.status(404).json({ error: 'Ruta no disponible.' }))
  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    const badRequest = error instanceof SyntaxError || error?.status === 413
    response.status(badRequest ? 400 : 500).json({
      error: badRequest ? 'No se pudo leer la solicitud.' : 'El servidor no pudo completar la solicitud.',
    })
  }
  api.use(handleError)
  return api
}
