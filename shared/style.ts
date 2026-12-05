import { normalize } from './music.js'
import type { Track } from './music.js'

export interface StyleTag {
  name: string
  strength: number
  isGenre?: boolean
}

const aliases: Record<string, string> = {
  rap: 'hip hop',
  dreampop: 'dream pop',
  lofi: 'lo fi',
  rnb: 'r b',
  'rhythm and blues': 'r b',
}

const personalTag = /\b(favou?rites?|scrobbles?|spotify|wishlist|playlist|best of|love at first|my music|to listen)\b/

export function styleProfile(track: Track, tags: StyleTag[], artists: ReadonlySet<string>) {
  const profile = new Map<string, number>()
  for (const { name, strength } of tags) {
    const label = normalize(name).replace(/\bhiphop\b/g, 'hip hop')
    const canonical = aliases[label] ?? label
    if (strength < 5 || !/\p{L}/u.test(label) || personalTag.test(label)
      || /\b(?:19|20)\d\d\b|^\d{2}s$/.test(label) || artists.has(label) || label === normalize(track.title)) continue
    const weight = Math.sqrt(strength / 100)
    profile.set(canonical, Math.max(profile.get(canonical) ?? 0, weight))
  }
  return profile
}

export function compareStyles(a?: ReadonlyMap<string, number>, b?: ReadonlyMap<string, number>) {
  if (!a || !b) return
  const shared = [...a].flatMap(([label, weight]) => {
    const other = b.get(label)
    return other === undefined ? [] : [{ label, strength: weight * other }]
  })
  if (shared.length < 2) return

  const size = (profile: ReadonlyMap<string, number>) =>
    Math.hypot(...profile.values())
  const dot = shared.reduce((total, label) => total + label.strength, 0)
  return {
    value: Math.min(1, dot / (size(a) * size(b))),
    labels: shared.sort((x, y) => y.strength - x.strength).map(label => label.label),
  }
}
