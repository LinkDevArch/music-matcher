import { normalize, recordingKey } from './music.js'
import type { Track, TrackQuery } from './music.js'

interface SearchPair {
  title: string
  artist: string
}

function pair(left: string, right: string): SearchPair[] {
  return [{ title: right, artist: left }, { title: left, artist: right }]
}

export function planTrackSearch(text: string) {
  const query = text.trim().replace(/\s+/g, ' ')
  const dash = query.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  const attribution = query.match(/^(.+?)\s+(?:by|de|por)\s+(.+)$/i)
  const explicit = dash ? pair(dash[1], dash[2])
    : attribution ? [{ title: attribution[1], artist: attribution[2] }] : []

  const words = query.split(' ')
  const middle = words.length / 2
  const boundaries = [...new Set([1, words.length - 1, Math.floor(middle), Math.ceil(middle)])]
    .filter(position => position > 0 && position < words.length)
  const implicit = explicit.length ? [] : boundaries.flatMap(position =>
    pair(words.slice(0, position).join(' '), words.slice(position).join(' ')))
  return { query, normalized: normalize(query), explicit, implicit }
}

type SearchPlan = ReturnType<typeof planTrackSearch>

function artistKey(value: string) {
  return normalize(value.replace(/(?<![\p{L}\p{N}])(?:\p{L}\.){2,}/gu, initials => initials.replaceAll('.', '')))
}

export function searchTitleKey(value: string) {
  return normalize(value.replace(/\s+(?:[([]\s*)?(?:feat\.?|ft\.?|featuring)\s+.+$/i, ''))
}

export function searchTrackKey(track: Track) {
  return `${artistKey(track.artist)}|${searchTitleKey(track.title)}`
}

function pairRelevance(track: Track, fields: TrackQuery, exact: number) {
  if (!fields.artist) return 0
  const artist = artistKey(fields.artist)
  const fullCredit = artistKey(track.artist)
  const primaryCredit = artistKey(track.artist.split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0])
  if (fullCredit !== artist && primaryCredit !== artist) return 0
  const guestCredit = fullCredit === artist ? 0 : 1
  const title = normalize(track.title)
  const fragment = normalize(fields.title)
  if (!fragment) return 0
  if (title === fragment || searchTitleKey(track.title) === fragment) return exact - guestCredit
  if (recordingKey(track) === recordingKey({ title: fields.title, artist: fields.artist })) return exact - 2 - guestCredit
  if (fragment.length >= 4 && title.startsWith(fragment)) return exact - 23
  return 0
}

export function searchRelevance(track: Track, plan: SearchPlan) {
  const query = plan.normalized
  if (!query) return 0
  const title = normalize(track.title)
  const artist = artistKey(track.artist)
  const credit = [title + ' ' + artist, artist + ' ' + title]
  const explicit = Math.max(0, ...plan.explicit.map(fields => pairRelevance(track, fields, 120)))
  const implicit = Math.max(0, ...plan.implicit.map(fields => pairRelevance(track, fields, 112)))
  if (explicit || implicit || credit.includes(query)) return Math.max(explicit, implicit, credit.includes(query) ? 112 : 0)
  if (title === query || searchTitleKey(track.title) === query) return plan.explicit.length ? 88 : 100
  if (artist === artistKey(plan.query)) return 96
  if (title.startsWith(query + ' ') || artist.startsWith(query + ' ')) return 72
  if (credit.some(value => value.startsWith(query))) return 66
  if (query.split(' ').every(token => (title + ' ' + artist).includes(token))) return 50
  return 0
}
