import { MAX_TRACKS, normalize } from './music.js'
import type { TrackQuery } from './music.js'

function splitColumns(line: string) {
  const delimiter = line.includes('\t') ? '\t' : line.includes(';') && !line.includes(',') ? ';' : ','
  const cells: string[] = []
  let value = ''
  let quoted = false

  for (let position = 0; position < line.length; position++) {
    const char = line[position]
    if (char === '"' && quoted && line[position + 1] === '"') {
      value += char
      position++
    } else if (char === '"') {
      quoted = !quoted
    } else if (char === delimiter && !quoted) {
      cells.push(value.trim())
      value = ''
    } else {
      value += char
    }
  }

  return [...cells, value.trim()]
}

export function parsePlaylist(text: string): TrackQuery[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const m3u = lines.some(line => line.startsWith('#EXTINF:'))
  const header = splitColumns(lines[0] ?? '').map(normalize)
  const titleIndex = header.findIndex(value => ['title', 'track', 'track name', 'titulo', 'cancion'].includes(value))
  const artistIndex = header.findIndex(value => ['artist', 'artists', 'artist name', 'artist name s', 'artista'].includes(value))
  const queries: TrackQuery[] = []

  for (const raw of titleIndex >= 0 && !m3u ? lines.slice(1) : lines) {
    if (m3u && !raw.startsWith('#EXTINF:')) continue
    if (!m3u && (/^#/.test(raw) || /^https?:\/\//i.test(raw))) continue
    const line = m3u ? raw.slice(raw.indexOf(',') + 1) : raw
    const columns = splitColumns(line)
    const parts = line.match(/^(.+?)\s+[-–—]\s+(.+)$/)
    const title = titleIndex >= 0 && !m3u ? columns[titleIndex] : parts ? parts[2] : columns[0]
    const artist = titleIndex >= 0 && !m3u ? columns[artistIndex] : parts ? parts[1] : columns[1]
    if (title && title.length <= 180 && (!artist || artist.length <= 180)) queries.push({ title, artist })
  }

  const unique = new Map(queries.map(query => [`${normalize(query.artist ?? '')}|${normalize(query.title)}`, query]))
  return [...unique.values()].slice(0, MAX_TRACKS)
}
