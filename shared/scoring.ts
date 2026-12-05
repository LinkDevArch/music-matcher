import { MATCH_MINIMUM, normalize, recordingKey, trackKey, uniqueTracks } from './music.js'
import type { Focus, Match, Track, TrackAlbum } from './music.js'
import { compareStyles, styleProfile } from './style.js'
import type { StyleTag } from './style.js'
import { compareGenres, genreProfile } from './genres.js'
import type { GenreInputs } from './genres.js'

const weights = {
  general: { community: 0.68, rhythm: 0.17, sound: 0.15, style: 0 },
  rhythm: { community: 0.15, rhythm: 0.85, sound: 0, style: 0 },
  sound: { community: 0.15, rhythm: 0, sound: 0.85, style: 0 },
}
const styleWeights = { community: 0, rhythm: 0.04, sound: 0.06, style: 0.90 }
const albumWeight = .70
const albumListeningWeight = .30

interface Rating {
  score: number
  exact: number
  coverage: number
}
interface RankedMatch {
  match: Match
  evidence: number
}

function ratingAt(exact: number, coverage: number): Rating {
  return { score: Math.floor(exact + 1e-8), exact, coverage }
}

function compareMatches(a: RankedMatch, b: RankedMatch) {
  return b.match.score - a.match.score || b.evidence - a.evidence
    || b.match.coverage - a.match.coverage || a.match.track.title.localeCompare(b.match.track.title)
}

export function canMatchByAlbum(community?: number): community is number {
  return community !== undefined && albumWeight + albumListeningWeight * community >= MATCH_MINIMUM / 100
}

function sameAlbum(a?: TrackAlbum, b?: TrackAlbum) {
  if (!a || !b || normalize(a.artist) !== normalize(b.artist)) return
  const same = a.id && b.id ? a.id === b.id : normalize(a.title) === normalize(b.title)
  return same ? a.title : undefined
}

function rhythmSimilarity(reference: number, candidate: number) {
  const ratio = candidate / reference
  const difference = Math.min(...[0.5, 1, 2].map(factor => Math.abs(Math.log2(ratio * factor))))
  return Math.max(0, 1 - difference * 1.65)
}

function weightedScore(signals: Record<keyof typeof styleWeights, number | undefined>, factors: typeof styleWeights) {
  let coverage = 0
  let total = 0
  for (const signal of Object.keys(factors) as Array<keyof typeof factors>) {
    const value = signals[signal]
    if (value === undefined || !Number.isFinite(value)) continue
    const weight = factors[signal]
    coverage += weight
    total += Math.max(0, Math.min(1, value)) * weight
  }
  if (coverage >= 0.66) return ratingAt((total / coverage) * 100, Math.round(coverage * 100))
}

function compare(reference: Track, track: Track, focus: Focus, evidence: {
  community?: number
  style?: ReturnType<typeof compareStyles>
  album?: string
  genre?: { value: number; description: string }
  artistAffinity?: number
  genreSource?: 'MusicBrainz'
  relatedArtist?: boolean
}): RankedMatch | undefined {
  const { community, style, album, genre, artistAffinity, genreSource, relatedArtist } = evidence
  const rhythm = reference.bpm && track.bpm ? rhythmSimilarity(reference.bpm, track.bpm) : undefined
  const differences = Object.entries(reference.sound ?? {}).flatMap(([feature, value]) => {
    const candidate = track.sound?.[feature]
    return candidate === undefined ? [] : [Math.abs(value - candidate)]
  })
  const sound = differences.length >= 2
    ? 1 - differences.reduce((total, value) => total + value, 0) / differences.length
    : undefined
  if ((focus === 'rhythm' && rhythm === undefined) || (focus === 'sound' && sound === undefined)) return

  const signals = { community, rhythm, sound, style: style?.value }
  let rating = weightedScore(signals, weights[focus])
  let basis: 'direct' | 'style' | 'album' | 'genre' | 'audio' = 'direct'
  if (focus === 'general') {
    const byStyle = style && weightedScore(signals, styleWeights)
    if (byStyle && (!rating || byStyle.exact > rating.exact
      || (byStyle.exact === rating.exact && byStyle.coverage > rating.coverage))) {
      rating = byStyle
      basis = 'style'
    }
    if (genre) {
      const genreScore = sound === undefined ? genre.value : .94 * genre.value + .06 * sound
      const byGenre = ratingAt(genreScore * 100, sound === undefined ? 94 : 100)
      if (!rating || byGenre.exact >= rating.exact) {
        rating = byGenre
        basis = 'genre'
      }
    }
    if (genreSource && relatedArtist && rhythm !== undefined && sound !== undefined) {
      const byAudio = ratingAt(100 * (.40 * rhythm + .60 * sound), 100)
      if (!rating || byAudio.exact > rating.exact) {
        rating = byAudio
        basis = 'audio'
      }
    }
    if (album && canMatchByAlbum(community) && (style?.value ?? 1) >= .75 && (sound ?? 1) >= .75) {
      const byAlbum = ratingAt((albumWeight + albumListeningWeight * community) * 100, 100)
      if (!rating || byAlbum.exact > rating.exact) {
        rating = byAlbum
        basis = 'album'
      }
    }
  }
  if (!rating) return

  const reasons: string[] = []
  if (basis === 'genre' && genre) {
    reasons.push(genre.description)
    if ((artistAffinity ?? 0) >= .38) reasons.push('Artistas relacionados en Last.fm')
  }
  if (relatedArtist) reasons.push('Artistas relacionados en ListenBrainz')
  if (basis === 'album') reasons.push(`Álbum compartido en Last.fm: ${album}`)
  if (basis === 'style' && style) {
    reasons.push(`Afinidad de estilo en Last.fm: ${Math.round(style.value * 100)} %`)
    reasons.push(`Etiquetas compartidas: ${style.labels.join(', ')}`)
  } else if (community !== undefined) {
    reasons.push(`Afinidad de escucha en Last.fm: ${Math.round(community * 100)} %`)
  }
  if (reference.bpm && track.bpm) reasons.push(`Tempo: ${Math.round(reference.bpm)} y ${Math.round(track.bpm)} BPM`)
  if (sound !== undefined) reasons.push(`Perfil sonoro: ${Math.round(sound * 100)} % de afinidad`)
  if (reference.key && track.key && reference.key.toLowerCase() === track.key.toLowerCase()) {
    reasons.push(`Tonalidad compartida: ${track.key}`)
  }

  const sources = [...new Set([
    ...(community !== undefined || basis === 'style' ? ['Last.fm'] : []),
    ...(basis === 'genre' ? [genreSource ?? 'Last.fm'] : []),
    ...(relatedArtist ? ['ListenBrainz'] : []),
    ...(track.sources ?? []),
    ...(reference.sources ?? []),
  ])]
  const { score, coverage, exact } = rating
  return {
    match: { track, reference, score, coverage, reasons, sources },
    // Extra evidence only resolves ties in the displayed percentage.
    evidence: (exact - score) + .5 * (community ?? 0) + .28 * (artistAffinity ?? 0)
      + .0025 * coverage + .18 * (sound ?? 0) + (relatedArtist ? .28 : 0),
  }
}

export function rankMatches(input: {
  seeds: Track[]
  candidates: Track[]
  focus: Focus
  limit: number
  community?: Map<string, Map<string, number>>
  expanded?: ReadonlyMap<string, ReadonlySet<string>>
  styles?: ReadonlyMap<string, StyleTag[]>
  albums?: ReadonlyMap<string, TrackAlbum>
  genres?: ReadonlyMap<string, GenreInputs>
  artistAffinities?: ReadonlyMap<string, ReadonlyMap<string, number>>
  genreSource?: 'MusicBrainz'
  relatedArtists?: ReadonlyMap<string, ReadonlySet<string>>
}) {
  const { seeds, candidates, focus, limit, community, expanded, styles, albums, genres, artistAffinities, genreSource, relatedArtists } = input
  const referenceKeys = new Set(seeds.map(recordingKey))
  const referenceIds = new Set(seeds.map(seed => seed.id))
  const artists = new Set([...seeds, ...candidates].flatMap(track =>
    [track.artist, ...track.artist.split(/,|\bfeat\.?\s+|\bfeaturing\s+/i)].map(normalize),
  ))
  const profiles = new Map(focus === 'general' && !genreSource && (styles || genres)
    ? [...seeds, ...candidates].map(track => {
      const key = trackKey(track)
      const profile = genres?.get(key)
      return [key, styleProfile(track, styles?.get(key) ?? (profile?.track.length ? profile.track : profile?.album) ?? [], artists)]
    })
    : [])
  const genresBySong = new Map(focus === 'general' && genres
    ? [...genres].map(([key, input]) => [key, genreProfile(input)])
    : [])

  const matches = uniqueTracks(candidates).flatMap(track => {
    const key = trackKey(track)
    if (referenceKeys.has(recordingKey(track)) || referenceIds.has(track.id)) return []
    const best = seeds.reduce<RankedMatch | undefined>((previous, seed) => {
      const listening = community?.get(seed.id)?.get(key)
      const linked = listening !== undefined || expanded?.get(seed.id)?.has(key)
      if (genreSource && !linked) return previous
      const referenceKey = trackKey(seed)
      const style = linked ? compareStyles(profiles.get(referenceKey), profiles.get(key)) : undefined
      const album = canMatchByAlbum(listening) ? sameAlbum(albums?.get(referenceKey), albums?.get(key)) : undefined
      const seedGenre = genresBySong.get(referenceKey)
      const foundGenre = genresBySong.get(key)
      const artistAffinity = artistAffinities?.get(seed.id)?.get(normalize(track.artist))
      const relatedArtist = relatedArtists?.get(seed.id)?.has(key)
      const genre = linked && seedGenre && foundGenre
        ? compareGenres(seedGenre, foundGenre, artistAffinity, listening, relatedArtist)
        : undefined
      if (genre?.conflict) return previous
      const current = compare(seed, track, focus, { community: listening, style, album, genre: genre?.alignment, artistAffinity, genreSource, relatedArtist })
      return current && (!previous || compareMatches(current, previous) < 0) ? current : previous
    }, undefined)
    return best && best.match.score >= MATCH_MINIMUM ? [best] : []
  })

  const ranked = matches.sort(compareMatches).map(result => result.match)
  const editions = new Set<string>()
  const unique = ranked.filter(match => {
    const key = recordingKey(match.track)
    if (editions.has(key)) return false
    editions.add(key)
    return true
  })
  if (unique.length <= limit) return unique

  let pool = unique
  if (focus === 'general' && genres) {
    const maxPerArtist = Math.max(2, Math.ceil(limit / 6))
    const counts = new Map<string, number>()
    const diverse = unique.filter(match => {
      const artist = normalize(match.track.artist)
      const count = counts.get(artist) ?? 0
      counts.set(artist, count + 1)
      return count < maxPerArtist
    })
    if (diverse.length >= limit) pool = diverse
    else {
      const selected = new Set(diverse.map(match => match.track.id))
      unique.filter(match => !selected.has(match.track.id)).slice(0, limit - diverse.length)
        .forEach(match => selected.add(match.track.id))
      pool = unique.filter(match => selected.has(match.track.id))
    }
  }

  return seeds.length > 1 ? balanceReferences(pool, limit) : pool.slice(0, limit)
}

function balanceReferences(ranked: Match[], limit: number) {
  const groups = new Map<string, Match[]>()
  for (const match of ranked) {
    const group = groups.get(match.reference.id) ?? []
    group.push(match)
    groups.set(match.reference.id, group)
  }
  if (groups.size < 2) return ranked.slice(0, limit)

  const take = new Set<string>()
  for (let position = 0; position < ranked.length && take.size < limit; position++) {
    for (const group of groups.values()) {
      const match = group[position]
      if (match) take.add(match.track.id)
      if (take.size === limit) break
    }
  }
  return ranked.filter(match => take.has(match.track.id))
}
