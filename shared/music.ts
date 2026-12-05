export const MATCH_MINIMUM = 90
export const MAX_TRACKS = 50

export type Focus = 'general' | 'rhythm' | 'sound'

export interface Track {
  id: string
  title: string
  artist: string
  duration?: number
  artwork?: string
  bpm?: number
  key?: string
  version?: string
  sound?: Record<string, number>
  sources?: string[]
}

export interface TrackMedia {
  artwork?: string
  album?: string
  providerUrl: string
  previewUrl?: string
}

export interface TrackAlbum {
  title: string
  artist: string
  id?: string
}

export interface Match {
  track: Track
  reference: Track
  score: number
  coverage: number
  reasons: string[]
  sources: string[]
}

export interface Generation {
  matches: Match[]
  seeds: Track[]
  focus: Focus
  appliedFocus: Focus
  limit: number
  compared: number
  notices: string[]
  albumSuggestions?: { title: string; reference: Track; tracks: Track[] }[]
  relatedSuggestions?: Track[]
}

export interface TrackQuery {
  title: string
  artist?: string
}

export function normalize(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function trackKey(track: Pick<Track, 'title' | 'artist'>) {
  return `${normalize(track.artist)}|${normalize(track.title)}`
}

export function recordingKey(track: Pick<Track, 'title' | 'artist'>) {
  const title = normalize(track.title)
    .replace(/\s+(?:19|20)\d{2}$/, '')
    .replace(/\s+(?:(?:19|20)\d{2}\s+)?remaster(?:ed)?(?:\s+(?:(?:19|20)\d{2}|version))?$/, '')
  return `${normalize(track.artist)}|${title}`
}

export function lastFmId(track: Pick<Track, 'title' | 'artist'>) {
  return `last:${trackKey(track)}`
}

export const itunesIdPattern = /^itunes:[1-9]\d{0,15}$/
export const deezerIdPattern = /^deezer:[1-9]\d{0,15}$/

export function uniqueTracks<T extends Pick<Track, 'title' | 'artist'> & { id?: string }>(tracks: T[]) {
  const seen = new Set<string>()
  const ids = new Set<string>()
  return tracks.filter(track => {
    const key = trackKey(track)
    if (seen.has(key) || (track.id && ids.has(track.id))) return false
    seen.add(key)
    if (track.id) ids.add(track.id)
    return true
  })
}

export function durationLabel(seconds?: number) {
  if (!seconds) return '—'
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}
