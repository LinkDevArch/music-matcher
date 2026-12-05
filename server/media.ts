import { deezerIdPattern, normalize, trackKey } from '../shared/music.js'
import type { Track, TrackAlbum, TrackMedia } from '../shared/music.js'
import { deezerJson } from './deezer.js'
import type { DeezerAlbum, DeezerTrack } from './deezer.js'

const editionTypes = {
  instrumental: /\binstrumentals?\b/,
  live: /\blive\b/,
  remix: /\bremix(?:es|ed)?\b/,
  karaoke: /\bkaraoke\b/,
  demo: /\bdemos?\b/,
  acapella: /\b(?:a cappella|acappella|acapella)\b/,
  edit: /\b(?:radio|single) edit\b/,
}

function editionOf(value: string) {
  const text = normalize(value)
  return Object.entries(editionTypes).filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind)
}

function albumEdition(album?: DeezerAlbum) {
  const title = normalize(album?.title ?? '')
  return /\b(instrumentals?|karaoke|remixes|demos|a cappella|acapella|acappella)\b|^live (at|in|from)\b/.test(title) ? title : ''
}

function versionSuffix(title: string) {
  return title.match(/(?:\s+[([]|\s+[-–—]\s+)([^)\]]+)[)\]]?$/)?.[1] ?? ''
}

function sameRecording(wanted: Track, candidate: DeezerTrack) {
  if (!candidate.title || !candidate.artist?.name || !Number.isSafeInteger(candidate.id) || candidate.id < 1) return false
  if (normalize(candidate.artist.name) !== normalize(wanted.artist) || normalize(candidate.title) !== normalize(wanted.title)) return false
  const expected = editionOf(`${wanted.version ?? ''} ${versionSuffix(wanted.title)}`)
  const actual = editionOf(`${candidate.title_version ?? ''} ${versionSuffix(candidate.title)} ${albumEdition(candidate.album)}`)
  if (expected.join('|') !== actual.join('|')) return false
  const label = normalize(wanted.version ?? '')
  if (label === 'explicit' && candidate.explicit_lyrics === false) return false
  return label !== 'clean' || candidate.explicit_lyrics === false
}

function coverUrl(url?: string) {
  if (!url) return
  try {
    const link = new URL(url)
    if (link.protocol === 'https:' && /(^|\.)dzcdn\.net$/.test(link.hostname)) return link.href
  } catch {
    return
  }
}

function safeTerm(value: string) {
  return value.replace(/["\\]/g, ' ').trim()
}

function mediaFor(row: DeezerTrack): TrackMedia {
  return {
    artwork: coverUrl(row.album?.cover_medium),
    album: row.album?.title,
    providerUrl: `https://www.deezer.com/track/${row.id}`,
    previewUrl: row.preview && row.readable !== false
      ? `https://widget.deezer.com/widget/light/track/${row.id}`
      : undefined,
  }
}

export function createMediaLookup(fetcher: typeof fetch, findAlbum: (track: Track) => Promise<TrackAlbum | undefined>) {
  const cache = new Map<string, { expires: number; promise: Promise<TrackMedia | null> }>()
  const albumCache = new Map<string, Promise<DeezerAlbum & { tracks?: { data?: DeezerTrack[] } } | undefined>>()

  const query = <T>(path: string, params?: Record<string, string>) => deezerJson<T>(fetcher, path, params)

  function albumTracks(album: TrackAlbum) {
    const key = trackKey({ title: album.title, artist: album.artist })
    const hit = albumCache.get(key)
    if (hit) return hit
    const promise = (async () => {
      const albums = await query<{ data?: DeezerAlbum[] }>('/search/album', {
        q: safeTerm(album.title), limit: '15',
      })
      const edition = albums.data?.find(item => Number.isSafeInteger(item.id) && item.id > 0
        && item.artist?.name && normalize(item.artist.name) === normalize(album.artist)
        && normalize(item.title) === normalize(album.title))
      if (!edition) return
      return query<DeezerAlbum & { tracks?: { data?: DeezerTrack[] } }>(`/album/${edition.id}`)
    })()
    if (albumCache.size >= 80) albumCache.delete(albumCache.keys().next().value!)
    albumCache.set(key, promise)
    void promise.then(albumResult => { if (!albumResult) albumCache.delete(key) }, () => albumCache.delete(key))
    return promise
  }

  async function lookup(track: Track) {
    if (deezerIdPattern.test(track.id)) {
      const id = Number(track.id.slice('deezer:'.length))
      const item = await query<DeezerTrack>(`/track/${id}`).catch(() => undefined)
      if (item?.id === id && sameRecording(track, item)) return mediaFor(item)
    }
    const { data = [] } = await query<{ data?: DeezerTrack[] }>('/search', {
      q: `artist:"${safeTerm(track.artist)}" track:"${safeTerm(track.title)}"`, limit: '15',
    })
    const match = (rows: DeezerTrack[]) => {
      const exact = rows.filter(row => sameRecording(track, row))
      return exact.find(row => row.readable !== false && row.preview) ?? exact[0]
    }
    const direct = match(data)
    if (direct) return mediaFor(direct)
    const broader = await query<{ data?: DeezerTrack[] }>('/search', {
      q: `${safeTerm(track.title)} ${safeTerm(track.artist)}`, limit: '15',
    }).catch(() => undefined)
    const exact = match(broader?.data ?? [])
    if (exact) return mediaFor(exact)

    const album = await findAlbum(track).catch(() => undefined)
    const release = album ? await albumTracks(album) : undefined
    const fromAlbum = release?.tracks?.data?.map(row => ({ ...row, album: release }))
      .find(row => sameRecording(track, row))
    return fromAlbum ? mediaFor(fromAlbum) : null
  }

  return (track: Track) => {
    const key = JSON.stringify([trackKey(track), track.version, deezerIdPattern.test(track.id) ? track.id : undefined])
    const hit = cache.get(key)
    if (hit && hit.expires > Date.now()) return hit.promise
    if (cache.size >= 400) cache.delete(cache.keys().next().value!)
    const promise = lookup(track).catch(error => {
      if (cache.get(key)?.promise === promise) cache.delete(key)
      throw error
    })
    cache.set(key, { expires: Date.now() + 300_000, promise })
    return promise
  }
}
