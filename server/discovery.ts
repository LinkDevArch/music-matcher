import { normalize, recordingKey, trackKey } from '../shared/music.js'
import type { Track } from '../shared/music.js'
import { genreSearchTerms } from '../shared/genres.js'
import type { GenreInputs } from '../shared/genres.js'
import { concurrentMap, LastFmAccessError, mbidPattern } from './providers.js'
import type { createProviders } from './providers.js'

type Providers = ReturnType<typeof createProviders>
type Suggestions = Awaited<ReturnType<Providers['similar']>>
type RankedCandidate = { track: Track; strength: number }
const CANDIDATE_LIMIT = 280
const ANCHORS_PER_SEED = 4
const MAX_ANCHORS = 8

export class DiscoveryUnavailableError extends Error {}

export async function discover(providers: Providers, seeds: Track[], expand: boolean) {
  const responses = await concurrentMap(seeds, 6, seed => providers.similar(seed).catch(error =>
    error instanceof LastFmAccessError ? error : undefined))
  if (responses.every(response => response instanceof LastFmAccessError)) {
    throw new DiscoveryUnavailableError(responses[0].message)
  }
  const suggestions = responses.map(response => Array.isArray(response) ? response : undefined)
  if (!expand && suggestions.every(result => result === undefined)) {
    throw new DiscoveryUnavailableError('No se pudo consultar Last.fm. Inténtalo de nuevo en un momento.')
  }

  const community = new Map<string, Map<string, number>>()
  const expanded = new Map<string, Set<string>>()
  const pool = new Map<string, RankedCandidate>()
  const seedKeys = new Set(seeds.map(recordingKey))
  const seedIds = new Set(seeds.map(seed => seed.id))

  function add(track: Track, strength: number) {
    const key = trackKey(track)
    if (seedIds.has(track.id) || seedKeys.has(recordingKey(track))) return
    const previous = pool.get(key)
    const metadata = previous && mbidPattern.test(previous.track.id) ? previous.track : track
    pool.set(key, { track: metadata, strength: Math.max(strength, previous?.strength ?? 0) })
    return key
  }

  for (const [index, seed] of seeds.entries()) {
    const scores = new Map<string, number>()
    for (const { affinity, ...track } of suggestions[index] ?? []) {
      const key = add(track, affinity)
      if (key) scores.set(key, Math.max(affinity, scores.get(key) ?? 0))
    }
    community.set(seed.id, scores)
    expanded.set(seed.id, new Set())
  }

  const referenceGenres = new Map<string, GenreInputs>()
  const chartGenres = new Map<string, Set<string>>()
  const artistAffinities = new Map<string, Map<string, number>>()
  if (expand) {
    const anchors = pickAnchors(seeds, suggestions)
    const [neighborhoods, genres, relatedArtists] = await Promise.all([
      concurrentMap(anchors, 4, anchor => providers.similar(anchor.track).catch(() => [])),
      referenceProfiles(providers, seeds),
      concurrentMap(seeds.slice(0, 4), 4, seed => providers.similarArtists(seed.artist).catch(() => [])),
    ])
    seeds.forEach((seed, index) => {
      referenceGenres.set(trackKey(seed), genres[index])
      const affinities = new Map((relatedArtists[index] ?? []).map(artist => [normalize(artist.artist), artist.affinity]))
      artistAffinities.set(seed.id, affinities)
    })

    for (const [index, anchor] of anchors.entries()) {
      const related = expanded.get(anchor.seed.id)!
      for (const { affinity, ...track } of neighborhoods[index].slice(0, 20)) {
        if (affinity < .15) continue
        const key = add(track, .65 * anchor.track.affinity * affinity)
        if (key) related.add(key)
      }
    }

    const chartLookups = seeds.slice(0, 4).flatMap((seed, index) =>
      genreSearchTerms(genres[index]).map(tag => ({ seed, tag }))).slice(0, 14)
    const artistLookups = Array.from({ length: 10 }, (_, rank) =>
      seeds.slice(0, 4).flatMap((seed, index) => {
        const related = relatedArtists[index]?.[rank]
        return related ? [{ seed, ...related }] : []
      })).flat().slice(0, 16)

    const [charts, artists] = await Promise.all([
      concurrentMap(chartLookups, 4, ({ tag }) => providers.taggedTracks(tag).catch(() => [])),
      concurrentMap(artistLookups, 5, ({ artist }) => providers.artistTracks(artist, 6).catch(() => [])),
    ])

    for (const [index, { seed, tag }] of chartLookups.entries()) {
      const related = expanded.get(seed.id)!
      charts[index].forEach((track, rank) => {
        const key = add(track, .52 - rank * .006)
        if (!key) return
        related.add(key)
        const labels = chartGenres.get(key) ?? new Set()
        labels.add(tag)
        chartGenres.set(key, labels)
      })
    }
    for (const [index, { seed, affinity }] of artistLookups.entries()) {
      const related = expanded.get(seed.id)!
      artists[index].forEach((track, rank) => {
        const key = add(track, .36 + .25 * affinity - rank * .012)
        if (key) related.add(key)
      })
    }
  }

  if (!pool.size && suggestions.every(result => result === undefined)) {
    throw new DiscoveryUnavailableError('Las consultas de descubrimiento no respondieron. Inténtalo de nuevo en un momento.')
  }
  const candidates = [...pool.values()].sort((a, b) => b.strength - a.strength).slice(0, CANDIDATE_LIMIT).map(item => item.track)
  return { candidates, community, expanded, referenceGenres, chartGenres, artistAffinities, incomplete: suggestions.includes(undefined) }
}

function pickAnchors(seeds: Track[], suggestions: (Suggestions | undefined)[]) {
  const anchors: { seed: Track; track: Suggestions[number] }[] = []
  const references = new Set(seeds.map(trackKey))
  const relatedLists = suggestions.map(list => list?.filter(track => track.affinity >= .20 && !references.has(trackKey(track))) ?? [])
  for (let rank = 0; rank < ANCHORS_PER_SEED && anchors.length < MAX_ANCHORS; rank++) {
    for (const [index, seed] of seeds.entries()) {
      const track = relatedLists[index][rank]
      if (!track) continue
      anchors.push({ seed, track })
      if (anchors.length >= MAX_ANCHORS) break
    }
  }
  return anchors
}

export function referenceProfiles(providers: Providers, seeds: Track[]) {
  return concurrentMap(seeds, 5, async seed => {
    const [track, album, artist] = await Promise.all([
      providers.styleTags(seed).catch(() => []),
      providers.albumTags(seed).catch(() => []),
      providers.artistTags(seed.artist).catch(() => []),
    ])
    return { track, album, artist } satisfies GenreInputs
  })
}
