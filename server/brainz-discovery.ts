import { genreSearchTerms } from '../shared/genres.js'
import type { GenreInputs } from '../shared/genres.js'
import { normalize, recordingKey, trackKey } from '../shared/music.js'
import type { Track } from '../shared/music.js'
import { batches, comparableRecording, concurrentMap, mbidPattern } from './providers.js'
import type { BrainzRecording, createProviders } from './providers.js'

type Providers = ReturnType<typeof createProviders>
type RadioTrack = { id: string; relatedArtist: boolean }
type RecordingTags = NonNullable<BrainzRecording['tag']>['recording']

function genreTags(tags: RecordingTags) {
  const confirmed = (tags ?? []).filter(tag => tag.genre_mbid && tag.count > 0)
  const maximum = Math.max(1, ...confirmed.map(tag => tag.count))
  return confirmed.map(({ tag, count }) => ({ name: tag, strength: 100 * count / maximum, isGenre: true }))
}

function profile(data?: BrainzRecording): GenreInputs {
  return {
    track: genreTags(data?.tag?.recording),
    album: genreTags(data?.tag?.release_group),
    artist: genreTags(data?.tag?.artist),
  }
}

function catalogTrack(id: string, data?: BrainzRecording): Track | undefined {
  const title = data?.recording?.name?.trim()
  const artist = data?.artist?.name?.trim()
  if (!title || !artist) return
  const length = data?.recording?.length ?? 0
  return { id, title, artist, duration: length >= 1000 ? Math.round(length / 1000) : undefined, sources: ['MusicBrainz'] }
}

async function metadata(providers: Providers, ids: string[]) {
  const groups = await concurrentMap(batches([...new Set(ids)], 25), 3,
    group => providers.brainzMetadata(group).catch(() => ({})))
  return Object.assign({}, ...groups) as Record<string, BrainzRecording>
}

function interleave(lists: RadioTrack[][], limit: number) {
  const ids = new Set<string>()
  const longest = Math.max(0, ...lists.map(list => list.length))
  for (let index = 0; index < longest && ids.size < limit; index++) {
    for (const list of lists) {
      if (list[index]) ids.add(list[index].id)
      if (ids.size === limit) break
    }
  }
  return [...ids]
}

export async function discoverWithBrainz(providers: Providers, seeds: Track[]) {
  const withId = seeds.filter(seed => mbidPattern.test(seed.id))
  const known = await metadata(providers, withId.map(seed => seed.id))
  function hasVerifiedCredit(seed: Track, id: string, data?: BrainzRecording) {
    const canonical = catalogTrack(id, data)
    return canonical && recordingKey(seed) === recordingKey(canonical) && comparableRecording(seed, canonical)
  }
  const unresolved = seeds.filter(seed => !hasVerifiedCredit(seed, seed.id, known[seed.id]))
  const variants = unresolved.length ? await providers.recordingVariants(unresolved, Math.min(3, unresolved.length)) : []
  const editions = new Map(unresolved.map((seed, index) => [seed.id,
    variants[index].filter(track => comparableRecording(seed, track)).slice(0, 3),
  ]))
  const discovered = await metadata(providers, [...editions.values()].flatMap(tracks => tracks.map(track => track.id)))
  const references = seeds.map(seed => {
    const direct = known[seed.id]
    const edition = editions.get(seed.id)?.find(track => hasVerifiedCredit(seed, track.id, discovered[track.id]))
    const data = hasVerifiedCredit(seed, seed.id, direct) ? direct : edition && discovered[edition.id]
    const artistId = data?.artist?.artists?.find(artist => normalize(artist.name) === normalize(seed.artist))?.artist_mbid
      ?? data?.artist?.artists?.[0]?.artist_mbid
    return { seed, id: data ? (edition?.id ?? seed.id) : undefined,
      artistId: artistId && mbidPattern.test(artistId) ? artistId : undefined, tags: profile(data) }
  })

  const missingAlbumGenres = references.flatMap(reference => reference.id && !reference.tags.album?.length
    && !genreSearchTerms(reference.tags).length ? [{ ...reference, id: reference.id }] : []).slice(0, 6)
  const artistIds = [...new Set(references.flatMap(reference => reference.artistId ? [reference.artistId] : []))]
  const [byArtist] = await Promise.all([
    concurrentMap(artistIds, 4, id => providers.brainzRadio(id).catch(() => [])),
    concurrentMap(missingAlbumGenres, 3, async ({ id, tags }) => {
      tags.album = genreTags(await providers.brainzReleaseGenres(id).catch(() => []))
    }),
  ])
  const terms = references.map(reference => genreSearchTerms(reference.tags).slice(0, 2))
  const queries = [...new Set(terms.flat())].slice(0, 14)
  const byGenre = await concurrentMap(queries, 3, tag => providers.brainzGenreRadio(tag).catch(() => []))
  const artistRadio = new Map(artistIds.map((id, index) => [id, byArtist[index]]))
  const genreRadio = new Map(queries.map((tag, index) => [tag, byGenre[index]]))

  const perSeed = references.map(({ artistId }, index) => {
    const radio = (artistId && artistRadio.get(artistId)) || []
    const charts = terms[index].flatMap(tag => genreRadio.get(tag) ?? []).filter(id => !radio.some(track => track.id === id))
    return [...radio, ...charts.map(id => ({ id, relatedArtist: false }))]
  })
  const referenceKeys = new Set(seeds.map(recordingKey))
  const recordingIds = interleave(perSeed, 230)
  const details = await metadata(providers, recordingIds)
  const candidatesById = new Map(recordingIds.flatMap(id => {
    const track = catalogTrack(id, details[id])
    return track && !referenceKeys.has(recordingKey(track)) ? [[id, track] as const] : []
  }))
  const genres = new Map(references.map(({ seed, tags }) => [trackKey(seed), tags]))
  for (const [id, track] of candidatesById) {
    const key = trackKey(track)
    if (!genres.has(key)) genres.set(key, profile(details[id]))
  }
  const expanded = new Map<string, Set<string>>()
  const relatedArtists = new Map<string, Set<string>>()
  references.forEach(({ seed }, index) => {
    const found = new Set<string>()
    const related = new Set<string>()
    for (const suggestion of perSeed[index]) {
      const track = candidatesById.get(suggestion.id)
      if (!track) continue
      const key = trackKey(track)
      found.add(key)
      if (suggestion.relatedArtist && normalize(track.artist) !== normalize(seed.artist)) related.add(key)
    }
    expanded.set(seed.id, found)
    relatedArtists.set(seed.id, related)
  })
  return { candidates: [...candidatesById.values()], genres, expanded, relatedArtists }
}
