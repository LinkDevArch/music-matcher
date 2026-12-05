import { setTimeout as delay } from 'node:timers/promises'
import { deezerIdPattern, itunesIdPattern, lastFmId, normalize, recordingKey, trackKey, uniqueTracks } from '../shared/music.js'
import type { Track, TrackAlbum, TrackQuery } from '../shared/music.js'
import { planTrackSearch, searchRelevance, searchTitleKey, searchTrackKey } from '../shared/search.js'
import { deezerJson } from './deezer.js'
import type { DeezerTrack } from './deezer.js'
import type { StyleTag } from '../shared/style.js'

export interface ProviderConfig {
  MUSICBRAINZ_USER_AGENT?: string
  LASTFM_API_KEY?: string
  GETSONGBPM_API_KEY?: string
}

export interface BrainzRecording {
  recording?: { name?: string; length?: number }
  artist?: { name?: string; artists?: { artist_mbid: string; name: string }[] }
  tag?: {
    artist?: BrainzTag[]
    recording?: BrainzTag[]
    release_group?: BrainzTag[]
  }
}

interface BrainzTag {
  tag: string
  count: number
  genre_mbid?: string
}

type CatalogMetadata = Pick<Track, 'bpm' | 'key' | 'sound'>
type FeaturedTrack = Track & { affinity: number }
type AcousticDocument = {
  rhythm?: { bpm?: number; onset_rate?: number }
  tonal?: { key_key?: string; key_scale?: string; chords_changes_rate?: number }
  lowlevel?: { average_loudness?: number; dynamic_complexity?: number }
}

class ProviderHttpError extends Error {
  constructor(readonly status: number) {
    super(`Servicio externo: ${status}`)
  }
}

export class LastFmAccessError extends Error {}

export const mbidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export async function concurrentMap<T, U>(items: T[], limit: number, work: (item: T, index: number) => Promise<U>) {
  const results: U[] = []
  let position = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (position < items.length) {
      const index = position++
      results[index] = await work(items[index], index)
    }
  }))
  return results
}

export function batches<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size))
}

function endpoint(base: string, params: Record<string, string>) {
  const url = new URL(base)
  url.search = new URLSearchParams(params).toString()
  return url
}

function numeric(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' && typeof value !== 'string') return
  if (typeof value === 'string' && !value.trim()) return
  const number = Number(value)
  return Number.isFinite(number) && number >= min && number <= max ? number : undefined
}

function normalizedFeatures(values: Record<string, [unknown, number]>) {
  return Object.fromEntries(Object.entries(values).flatMap(([name, [value, max]]) => {
    const number = numeric(value, 0, Number.MAX_VALUE)
    return number === undefined ? [] : [[name, Math.min(number / max, 1)]]
  }))
}

function parseAcoustic(data: AcousticDocument): CatalogMetadata {
  const { rhythm, tonal, lowlevel } = data
  const sound = normalizedFeatures({
    loudness: [lowlevel?.average_loudness, 1],
    dynamics: [lowlevel?.dynamic_complexity, 20],
    onset: [rhythm?.onset_rate, 12],
    chordChanges: [tonal?.chords_changes_rate, 1],
  })
  return {
    bpm: numeric(rhythm?.bpm, 30, 320),
    key: tonal?.key_key && tonal.key_scale
      ? `${tonal.key_key}${tonal.key_scale === 'minor' ? 'm' : ''}`
      : undefined,
    sound: Object.keys(sound).length ? sound : undefined,
  }
}

function phrase(text: string) {
  return `"${text.replace(/["\\]/g, ' ')}"`
}

type MBResult = {
  recordings?: {
    id: string
    title: string
    length?: number
    disambiguation?: string
    'artist-credit'?: { name: string; joinphrase?: string }[]
  }[]
}

type LastTrack = {
  name: string
  artist?: string | { name: string }
  mbid?: string
  duration?: number | string
  listeners?: number | string
  album?: { artist?: string; title?: string; mbid?: string }
}

type ItunesSong = {
  kind?: string
  trackId?: number
  trackName?: string
  artistName?: string
  trackTimeMillis?: number
  collectionId?: number
  collectionName?: string
}

function itunesTrack(row: ItunesSong): Track | undefined {
  const id = `itunes:${row.trackId}`
  const title = row.trackName?.trim()
  const artist = row.artistName?.trim()
  if (row.kind !== 'song' || !itunesIdPattern.test(id) || !title || !artist) return
  const duration = numeric(row.trackTimeMillis, 1000, 7_200_000)
  return { id, title, artist, duration: duration && Math.round(duration / 1000), sources: ['iTunes'] }
}

function deezerTrack(row: DeezerTrack): Track | undefined {
  const id = `deezer:${row.id}`
  const title = row.title?.trim()
  const artist = row.artist?.name?.trim()
  if (!deezerIdPattern.test(id) || !Number.isSafeInteger(row.id) || !title || !artist) return
  const version = row.title_version?.trim()
  return { id, title, artist, duration: numeric(row.duration, 1, 7200),
    version: version && !normalize(title).endsWith(normalize(version)) ? version : undefined, sources: ['Deezer'] }
}

function lastTrack(row: LastTrack, duration?: number): Track | undefined {
  const artist = typeof row.artist === 'string' ? row.artist : row.artist?.name
  if (!artist?.trim() || !row.name?.trim()) return
  const identity = { title: row.name.trim(), artist: artist.trim() }
  return {
    ...identity,
    id: row.mbid && mbidPattern.test(row.mbid) ? row.mbid.toLowerCase() : lastFmId(identity),
    duration: duration ? Math.round(duration) : undefined,
    sources: ['Last.fm'],
  }
}

function sameSong(track: Track, query: TrackQuery) {
  return normalize(track.title) === normalize(query.title)
    && (!query.artist || normalize(track.artist) === normalize(query.artist))
}

const alternateVersion = /\b(live|remix|mix|instrumental|acapella|a cappella|clean|demo|karaoke|edit|rehearsal)\b/i

export function comparableRecording(track: Track, variant: Track) {
  if (track.id === variant.id) return true
  if (alternateVersion.test(track.version ?? '') || alternateVersion.test(variant.version ?? '')) return false
  return !track.duration || !variant.duration || Math.abs(track.duration - variant.duration) <= Math.max(12, track.duration * .08)
}

function standardRecordingFirst(a: Track, b: Track) {
  const priority = (track: Track) => Number(!alternateVersion.test(track.version ?? '')) * 2 + Number(Boolean(track.duration))
  return priority(b) - priority(a)
}

export function createProviders(config: ProviderConfig, fetcher: typeof fetch = fetch) {
  const cache = new Map<string, { expires: number; result: Promise<unknown> }>()
  let lastMusicBrainzStart = 0
  let musicBrainzQueue = Promise.resolve()
  let musicBrainzWaiting = 0
  let lastFmBlockedUntil = 0

  async function json<T>(url: URL, headers: Record<string, string> = {}, signal?: AbortSignal, timeoutMs = 4500): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs)
    const response = await fetcher(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { accept: 'application/json', ...headers },
    })
    if (!response.ok) {
      if (url.hostname === 'ws.audioscrobbler.com' && response.status === 403) {
        const detail = await response.json().catch(() => null) as { error?: number } | null
        if (detail?.error === 33) throw new LastFmAccessError('Last.fm requiere Pro para esta clave.')
      }
      throw new ProviderHttpError(response.status)
    }
    return await response.json() as T
  }

  function cached<T>(key: string, work: () => Promise<T>, ttl = 3_600_000): Promise<T> {
    const hit = cache.get(key)
    if (hit && hit.expires > Date.now()) return hit.result as Promise<T>
    if (cache.size >= 1500) {
      const oldest = cache.keys().next().value
      if (oldest) cache.delete(oldest)
    }
    const result = work().catch(error => {
      if (cache.get(key)?.result === result) cache.delete(key)
      throw error
    })
    cache.set(key, { expires: Date.now() + ttl, result })
    return result
  }

  async function musicBrainzRequest<T>(path: string, params: Record<string, string>) {
    if (musicBrainzWaiting >= 18) throw new Error('MusicBrainz está ocupado')
    musicBrainzWaiting++
    const slot = musicBrainzQueue.then(async () => {
      await delay(Math.max(0, 1200 - (Date.now() - lastMusicBrainzStart)))
      lastMusicBrainzStart = Date.now()
      musicBrainzWaiting--
    })
    musicBrainzQueue = slot.catch(() => undefined)
    await slot
    return json<T>(
      endpoint(`https://musicbrainz.org/ws/2/${path}`, { ...params, fmt: 'json' }),
      { 'User-Agent': config.MUSICBRAINZ_USER_AGENT || 'MusicMatcher/1.0' },
      undefined,
      6500,
    )
  }

  function recordings(query: string, limit: number) {
    return cached(`mb:${limit}:${query}`, async () => {
      const params = { query, limit: String(limit) }
      const data = await musicBrainzRequest<MBResult>('recording', params).catch(async error => {
        const transient = error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')
          || (error instanceof ProviderHttpError && error.status >= 500)
        if (!transient) throw error
        await delay(1200)
        return musicBrainzRequest<MBResult>('recording', params)
      })
      return (data.recordings ?? []).flatMap(row => {
        const artist = row['artist-credit']?.map(credit => credit.name + (credit.joinphrase ?? '')).join('')
        if (!artist || !row.title || !mbidPattern.test(row.id)) return []
        return [{
          id: row.id.toLowerCase(), title: row.title, artist,
          version: row.disambiguation || undefined,
          duration: row.length ? Math.round(row.length / 1000) : undefined,
          sources: ['MusicBrainz'],
        }]
      })
    })
  }

  function brainzReleaseGenres(id: string) {
    type Release = { status?: string; 'release-group'?: { id: string; 'secondary-types'?: string[] } }
    type Genre = { name: string; count: number; id: string }
    return cached(`mb:release-genres-for:${id}`, async () => {
      const { releases } = await musicBrainzRequest<{ releases?: Release[] }>(`recording/${id}`, { inc: 'releases+release-groups' })
      const groups = new Set((releases ?? []).flatMap(release => {
        const group = release['release-group']
        return group && mbidPattern.test(group.id) && release.status === 'Official' && !group['secondary-types']?.length ? [group.id] : []
      }))
      if (groups.size !== 1) return []
      const group = [...groups][0]
      return cached(`mb:release-genres:${group}`, async () => {
        const { genres } = await musicBrainzRequest<{ genres?: Genre[] }>(`release-group/${group}`, { inc: 'genres' })
        return (genres ?? []).map(genre => ({ tag: genre.name, count: genre.count, genre_mbid: genre.id }))
      })
    })
  }

  async function lastFm<T>(method: string, params: Record<string, string>) {
    if (!config.LASTFM_API_KEY?.trim()) throw new LastFmAccessError('Last.fm no está configurado.')
    if (lastFmBlockedUntil > Date.now()) throw new LastFmAccessError('Last.fm requiere Pro para esta clave.')
    const data = await json<T & { error?: number }>(endpoint('https://ws.audioscrobbler.com/2.0/', {
      ...params, method, format: 'json', api_key: config.LASTFM_API_KEY,
    }), { 'User-Agent': config.MUSICBRAINZ_USER_AGENT || 'MusicMatcher/1.0' }).catch(error => {
      if (error instanceof LastFmAccessError) lastFmBlockedUntil = Date.now() + 300_000
      throw error
    })
    if (data.error === 33) {
      lastFmBlockedUntil = Date.now() + 300_000
      throw new LastFmAccessError('Last.fm requiere Pro para esta clave.')
    }
    if (data.error && data.error !== 6 && data.error !== 7) throw new Error(`Last.fm respondió con código ${data.error}`)
    return data
  }

  function itunesRows(method: 'search' | 'lookup', params: Record<string, string>) {
    return cached(`itunes:${method}:${JSON.stringify(params)}`, async () => {
      const data = await json<{ results?: ItunesSong[] }>(endpoint(`https://itunes.apple.com/${method}`, {
        entity: 'song', ...params,
      }))
      return data.results ?? []
    })
  }

  function itunesSearch(term: string) {
    return itunesRows('search', { term, media: 'music', limit: '16' })
  }

  function deezerSearch(term: string, pair?: TrackQuery) {
    const query = pair ? `track:${phrase(pair.title)} artist:${phrase(pair.artist ?? '')}` : term
    return cached(`deezer:search:${query}`, async () => {
      const { data = [] } = await deezerJson<{ data?: DeezerTrack[] }>(fetcher, '/search', { q: query, limit: '30' })
      return data.flatMap(row => deezerTrack(row) ?? [])
    })
  }

  async function findItunesTrack(query: TrackQuery) {
    const itunesId = 'id' in query && typeof query.id === 'string' && itunesIdPattern.test(query.id) ? query.id : undefined
    const rows = itunesId
      ? await itunesRows('lookup', { id: itunesId.slice('itunes:'.length) })
      : await itunesSearch([query.title, query.artist].filter(Boolean).join(' '))
    return rows.find(row => {
      const track = itunesTrack(row)
      return track && sameSong(track, query) && (!itunesId || track.id === itunesId)
    })
  }

  async function albumSuggestions(reference: Track) {
    const song = await findItunesTrack(reference)
    const verified = song && itunesTrack(song)
    if (!song?.collectionId || !song.collectionName || !verified || !comparableRecording(reference, verified)) return
    const rows = await itunesRows('lookup', { id: String(song.collectionId) })
    const tracks = uniqueTracks(rows.flatMap(row => {
      const track = itunesTrack(row)
      return track && row.collectionId === song.collectionId && normalize(track.artist) === normalize(reference.artist)
        && recordingKey(track) !== recordingKey(reference) ? [track] : []
    }))
    if (tracks.length) return { title: song.collectionName, reference, tracks }
  }

  function brainzMetadata(ids: string[]) {
    const recording_mbids = [...new Set(ids)].sort().join(',')
    return cached(`listenbrainz:metadata:${recording_mbids}`, () => json<Record<string, BrainzRecording>>(
      endpoint('https://api.listenbrainz.org/1/metadata/recording/', { recording_mbids, inc: 'tag artist' }),
    ))
  }

  function brainzRadio(artist: string) {
    return cached(`listenbrainz:radio:${artist}`, async () => {
      const groups = await json<Record<string, { recording_mbid: string }[]>>(
        endpoint(`https://api.listenbrainz.org/1/lb-radio/artist/${artist}`, {
          mode: 'easy', max_similar_artists: '12', max_recordings_per_artist: '6', pop_begin: '0', pop_end: '100',
        }),
      )
      const playlists = Object.entries(groups).filter(([id, tracks]) => mbidPattern.test(id) && Array.isArray(tracks))
      return Array.from({ length: 6 }, (_, index) => playlists.flatMap(([artistId, tracks]) => {
        const id = tracks[index]?.recording_mbid
        return id && mbidPattern.test(id) ? [{ id, relatedArtist: artistId !== artist }] : []
      })).flat()
    })
  }

  function brainzGenreRadio(tag: string) {
    return cached(`listenbrainz:tag:${tag}`, async () => {
      const rows = await json<{ recording_mbid: string }[]>(endpoint('https://api.listenbrainz.org/1/lb-radio/tags', {
        tag, operator: 'or', count: '35', pop_begin: '20', pop_end: '100',
      }))
      return Array.isArray(rows) ? rows.map(row => row.recording_mbid).filter(id => mbidPattern.test(id)) : []
    })
  }

  function lastSearch(query: TrackQuery) {
    const cacheKey = `last-search:${JSON.stringify([query.artist, query.title])}`
    return cached(cacheKey, async () => {
      const data = await lastFm<{ results?: { trackmatches?: { track?: LastTrack[] } } }>('track.search', {
        track: query.title, ...(query.artist ? { artist: query.artist } : {}), limit: '12',
      })
      return (data.results?.trackmatches?.track ?? []).flatMap(row => {
        const track = lastTrack(row)
        return track ? [{ ...track, listeners: numeric(row.listeners, 0, Number.MAX_VALUE) ?? 0 }] : []
      })
    })
  }

  function lastArtistTracks(artist: string, limit = 8) {
    return cached(`last-artist:${normalize(artist)}:${limit}`, async () => {
      const data = await lastFm<{ toptracks?: { track?: LastTrack[] } }>('artist.gettoptracks', {
        artist, limit: String(limit),
      })
      return (data.toptracks?.track ?? []).flatMap(row => lastTrack(row) ?? [])
        .filter(track => normalize(track.artist) === normalize(artist))
    })
  }

  async function search(text: string, isActive = () => true) {
    const plan = planTrackSearch(text)
    if (!plan.normalized) return []
    const { query, explicit, implicit } = plan
    type SearchResult = Track & { listeners?: number }
    function ranked(rows: SearchResult[], catalog: Track[] = []) {
      const positions = new Map<string, number>()
      catalog.forEach((track, index) => {
        const key = searchTrackKey(track)
        if (!positions.has(key)) positions.set(key, index)
      })
      const position = (track: Track) => positions.get(searchTrackKey(track)) ?? catalog.length
      const tracks = rows.map(track => ({ track, relevance: searchRelevance(track, plan) }))
        .filter(row => row.relevance > 0)
        .sort((a, b) => b.relevance - a.relevance || position(a.track) - position(b.track)
          || standardRecordingFirst(a.track, b.track) || (b.track.listeners ?? 0) - (a.track.listeners ?? 0))
      const first = tracks[0]
      const artist = first && first.relevance >= 108 ? normalize(first.track.artist) : undefined
      const relevant = artist ? tracks.filter(row => row.relevance >= 108 || normalize(row.track.artist) === artist) : tracks
      const seen = new Set<string>()
      return uniqueTracks(relevant.map(({ track: { listeners: _listeners, ...track } }) => track)).filter(track => {
        const key = searchTrackKey(track)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      }).slice(0, 12)
    }

    let available: SearchResult[] = []
    if (config.LASTFM_API_KEY && lastFmBlockedUntil <= Date.now()) {
      const primary = explicit.length
        ? await concurrentMap(explicit, 2, term => lastSearch(term).catch(() => []))
        : [await lastSearch({ title: query }).catch(() => [])]
      available = primary.flat()
      if (!isActive()) return []
      if (available.some(track => searchRelevance(track, plan) >= (explicit.length ? 118 : 108))) return ranked(available)

      if (explicit.length) {
        available.push(...await lastSearch({ title: query }).catch(() => []))
      } else if (lastFmBlockedUntil <= Date.now()) {
        const [artistTracks, pairs] = await Promise.all([
          lastArtistTracks(query).catch(() => []),
          concurrentMap(implicit, 4, fields => isActive() ? lastSearch(fields).catch(() => []) : Promise.resolve([])),
        ])
        available.push(...artistTracks, ...pairs.flat())
      }
      if (!isActive()) return []
      const artistsWithTitle = new Set(available.filter(track => searchTitleKey(track.title) === plan.normalized)
        .map(track => normalize(track.artist)))
      if (artistsWithTitle.size < 2 && available.some(track => searchRelevance(track, plan) >= 66)) return ranked(available)
    }

    const pairs = explicit.length ? explicit : implicit
    const expression = [
      `recording:${phrase(query)}^3`, `artist:${phrase(query)}`,
      ...pairs.map(term => `(recording:${phrase(term.title)} AND artist:${phrase(term.artist)})`),
    ].join(' OR ')
    const [brainz, itunes, deezer] = await Promise.allSettled([
      recordings(expression, 45),
      itunesSearch(query).then(rows => rows.flatMap(row => itunesTrack(row) ?? [])),
      explicit.length ? concurrentMap(explicit, 2, pair => deezerSearch(query, pair).catch(() => []))
        .then(rows => rows.flat()) : deezerSearch(query),
    ])
    const catalog = deezer.status === 'fulfilled' ? deezer.value : []
    const fallback = ranked([...available, ...(brainz.status === 'fulfilled' ? brainz.value : []),
      ...(itunes.status === 'fulfilled' ? itunes.value : []), ...catalog], catalog)
    if (!fallback.length && brainz.status === 'rejected' && itunes.status === 'rejected' && deezer.status === 'rejected') throw brainz.reason
    return fallback
  }

  async function recordingVariants(queries: TrackQuery[], priority = 0) {
    const expression = (item: TrackQuery) => `recording:${phrase(item.title)}${item.artist ? ` AND artist:${phrase(item.artist)}` : ''}`
    const select = (pool: Track[], item: TrackQuery) => pool.filter(track => sameSong(track, item)).sort(standardRecordingFirst)
    const groups = await concurrentMap(batches(queries, 4), 2, async group => {
      const query = group.length === 1 ? expression(group[0]) : group.map(item => `(${expression(item)})`).join(' OR ')
      const pool = await recordings(query, group.length === 1 ? 25 : 100).catch(() => [] as Track[])
      return group.map(item => select(pool, item))
    })
    const variants = groups.flat()
    const urgent = queries.slice(0, priority).flatMap((item, index) => variants[index].length ? [] : [{ item, index }])
    await concurrentMap(urgent, 2, async ({ item, index }) => {
      const pool = await recordings(expression(item), 30).catch(() => [] as Track[])
      variants[index] = select(pool, item)
    })
    return variants
  }

  function lastDetails(title: string, artist: string) {
    return cached(`last-info:${trackKey({ title, artist })}`, async () => {
      const data = await lastFm<{ track?: LastTrack }>('track.getinfo', {
        artist, track: title, autocorrect: '1',
      })
      return data.track
    })
  }

  async function lastInfo(query: TrackQuery) {
    if (!query.artist) return (await lastSearch(query)).find(track => sameSong(track, query))
    const result = await lastDetails(query.title, query.artist)
    if (!result) return
    const millis = numeric(result.duration, 1, 7_200_000)
    const track = lastTrack(result, millis ? Math.round(millis / 1000) : undefined)
    if (track && sameSong(track, query)) return track
  }

  function isRecordingAlias(recording: Track, input: Track) {
    if (sameSong(recording, input)) return true
    if (normalize(recording.artist) !== normalize(input.artist)) return false
    if (mbidPattern.test(input.id) && recording.id === input.id) return true
    const withoutYear = (title: string) => normalize(title).replace(/\s+(?:19|20)\d{2}$/, '')
    return withoutYear(recording.title) === withoutYear(input.title)
  }

  async function album(track: Track): Promise<TrackAlbum | undefined> {
    const result = await lastDetails(track.title, track.artist)
    const release = result?.album
    if (!result || !release?.artist?.trim() || !release.title?.trim()) return
    const recording = lastTrack(result)
    const artist = release.artist.trim()
    if (!recording || !isRecordingAlias(recording, track) || normalize(artist) !== normalize(track.artist)) return
    return {
      artist, title: release.title.trim(),
      id: release.mbid && mbidPattern.test(release.mbid) ? release.mbid.toLowerCase() : undefined,
    }
  }

  async function resolve(queries: TrackQuery[]) {
    const online = await concurrentMap(queries, 5, async query => config.LASTFM_API_KEY
      ? lastInfo(query).catch(() => undefined)
      : undefined)
    const unresolved = queries.filter((_, index) => !online[index])
    const variants = await recordingVariants(unresolved)
    let position = 0
    return concurrentMap(online.map(track => track ?? variants[position++]?.[0]), 4, async (track, index) => {
      if (track) return track
      const row = await findItunesTrack(queries[index]).catch(() => undefined)
      return row && itunesTrack(row)
    })
  }

  function similar(track: Track) {
    return cached(`last-similar:${trackKey(track)}`, async (): Promise<FeaturedTrack[]> => {
      const data = await lastFm<{ similartracks?: { track?: (LastTrack & { match: string | number })[] } }>(
        'track.getsimilar', { artist: track.artist, track: track.title, limit: '80', autocorrect: '1' },
      )
      return (data.similartracks?.track ?? []).flatMap(row => {
        const affinity = numeric(row.match, 0, 1)
        const match = lastTrack(row, numeric(row.duration, 1, 7200))
        return match && affinity !== undefined ? [{ ...match, affinity }] : []
      })
    })
  }

  function topTags(title: string, artist: string) {
    return cached(`last-tags:${trackKey({ title, artist })}`, async (): Promise<StyleTag[]> => {
      const data = await lastFm<{ toptags?: { tag?: { name: string; count?: number | string }[] } }>(
        'track.gettoptags', { track: title, artist, autocorrect: '1' },
      )
      return (data.toptags?.tag ?? []).slice(0, 15).flatMap(tag => {
        const strength = numeric(tag.count, 5, 100)
        return tag.name && strength !== undefined ? [{ name: tag.name, strength }] : []
      })
    })
  }

  function taggedTracks(tag: string) {
    return cached(`last-tag-tracks:${normalize(tag)}`, async () => {
      const data = await lastFm<{ tracks?: { track?: LastTrack[] }; toptracks?: { track?: LastTrack[] } }>(
        'tag.gettoptracks', { tag, limit: '35' },
      )
      return (data.tracks?.track ?? data.toptracks?.track ?? []).flatMap(row => lastTrack(row) ?? [])
    })
  }

  async function styleTags(track: Track) {
    const tags = await topTags(track.title, track.artist)
    if (tags.length >= 2) return tags
    const artist = track.artist.split(/,|\bfeat\.?\s+|\bfeaturing\s+/i)[0].trim()
    const title = track.title.replace(/\s+[([](?:feat\.?|featuring)\s+.*$/i, '').trim()
    if (artist === track.artist && title === track.title) return tags
    return topTags(title, artist).catch(() => tags)
  }

  function namedTags(method: 'artist.gettoptags' | 'album.gettoptags', params: Record<string, string>) {
    return cached(`last-genre:${method}:${JSON.stringify(params)}`, async (): Promise<StyleTag[]> => {
      const data = await lastFm<{ toptags?: { tag?: { name: string; count?: number | string }[] } }>(method, params)
      return (data.toptags?.tag ?? []).slice(0, 15).flatMap(tag => {
        const strength = numeric(tag.count, 3, 100)
        return tag.name && strength !== undefined ? [{ name: tag.name, strength }] : []
      })
    })
  }

  function artistTags(artist: string) {
    return namedTags('artist.gettoptags', { artist })
  }

  async function albumTags(track: Track) {
    const release = await album(track)
    return release ? namedTags('album.gettoptags', { artist: release.artist, album: release.title }) : []
  }

  function similarArtists(artist: string) {
    return cached(`last-similar-artist:${normalize(artist)}`, async () => {
      const data = await lastFm<{ similarartists?: { artist?: { name: string; match?: string | number }[] } }>(
        'artist.getsimilar', { artist, limit: '12', autocorrect: '1' },
      )
      return (data.similarartists?.artist ?? []).flatMap(entry => {
        const affinity = numeric(entry.match, .28, 1)
        return entry.name && affinity !== undefined ? [{ artist: entry.name, affinity }] : []
      })
    })
  }

  function acoustic(ids: string[]) {
    return cached(`acoustic:${[...ids].sort().join(';')}`, async () => {
      const data = await json<Record<string, Record<string, AcousticDocument>>>(
        endpoint('https://acousticbrainz.org/api/v1/low-level', {
          recording_ids: ids.join(';'),
          features: [
            'rhythm.bpm', 'rhythm.onset_rate', 'tonal.key_key', 'tonal.key_scale',
            'tonal.chords_changes_rate', 'lowlevel.average_loudness', 'lowlevel.dynamic_complexity',
          ].join(';'),
        }),
      )
      return new Map(ids.flatMap(id => data[id]?.['0'] ? [[id, parseAcoustic(data[id]['0'])]] : []))
    })
  }

  function tempo(track: Track, signal: AbortSignal) {
    if (!config.GETSONGBPM_API_KEY || signal.aborted) return Promise.resolve(undefined)
    return cached(`bpm:${trackKey(track)}`, async (): Promise<CatalogMetadata | undefined> => {
      const data = await json<{ search?: {
        title: string; artist?: { name?: string }; tempo?: number | string
        key_of?: string; acousticness?: number | string; danceability?: number | string
      }[] }>(endpoint('https://api.getsong.co/search/', {
        type: 'both', lookup: `song:${track.title} artist:${track.artist}`, limit: '6',
      }), { 'X-API-KEY': config.GETSONGBPM_API_KEY! }, signal)
      const hit = Array.isArray(data.search) && data.search.find(row => row.artist?.name
        && trackKey({ title: row.title, artist: row.artist.name }) === trackKey(track))
      if (!hit) return
      return {
        bpm: numeric(hit.tempo, 30, 320),
        key: hit.key_of || undefined,
        sound: normalizedFeatures({ danceability: [hit.danceability, 100], acousticness: [hit.acousticness, 100] }),
      }
    })
  }

  return { search, resolve, recordingVariants, similar, styleTags, taggedTracks, album, albumSuggestions, artistTags, albumTags, similarArtists, artistTracks: lastArtistTracks,
    brainzMetadata, brainzRadio, brainzGenreRadio, brainzReleaseGenres, acoustic, tempo }
}
