import { normalize, recordingKey, trackKey, uniqueTracks } from '../shared/music.js'
import type { Focus, Generation, Track, TrackAlbum } from '../shared/music.js'
import { canMatchByAlbum, rankMatches } from '../shared/scoring.js'
import { batches, comparableRecording, concurrentMap, mbidPattern } from './providers.js'
import type { createProviders } from './providers.js'
import type { GenreInputs } from '../shared/genres.js'
import { genreSearchTerms } from '../shared/genres.js'
import { discover, DiscoveryUnavailableError, referenceProfiles } from './discovery.js'
import { discoverWithBrainz } from './brainz-discovery.js'

type Providers = ReturnType<typeof createProviders>
type AcousticMetadata = Pick<Track, 'bpm' | 'key' | 'sound'>
const focusLabels = { rhythm: 'Ritmo', sound: 'Sonido' }

function hasFocusData(metadata: AcousticMetadata | undefined, focus: Focus) {
  if (focus === 'rhythm') return Boolean(metadata?.bpm)
  if (focus === 'sound') return Object.keys(metadata?.sound ?? {}).length >= 2
  return Boolean(metadata?.bpm || metadata?.sound)
}

async function getAcousticData(providers: Providers, tracks: Track[]) {
  const ids = [...new Set(tracks.map(track => track.id).filter(id => mbidPattern.test(id)))]
  const results = await concurrentMap(batches(ids, 25), 4, group => providers.acoustic(group).catch(() => undefined))
  return {
    data: new Map(results.flatMap(result => result ? [...result] : [])),
    incomplete: results.includes(undefined),
  }
}

async function enrichTracks(providers: Providers, seeds: Track[], candidates: Track[], focus: Focus, tempoEnabled: boolean) {
  const tracks = [...seeds, ...candidates]
  const direct = await getAcousticData(providers, tracks)
  const needsData = (track: Track) => !hasFocusData(direct.data.get(track.id), focus)
  const pendingSeeds = seeds.filter(needsData)
  const pending = [
    ...pendingSeeds,
    ...candidates.filter(needsData).slice(0, focus === 'general' ? 8 : 16),
  ]
  const priority = focus === 'general' ? 0 : Math.min(pendingSeeds.length + 3, 6)
  const variants = (await providers.recordingVariants(pending, priority)).map((matches, index) =>
    matches.filter(track => comparableRecording(pending[index], track) && track.id !== pending[index].id)
      .slice(0, 5))
  const alternate = await getAcousticData(providers, variants.flat())
  const editions = new Map(pending.flatMap((track, index) => {
    const match = variants[index].find(variant => hasFocusData(alternate.data.get(variant.id), focus))
    return match ? [[track.id, match]] : []
  }))

  const fallbackSignal = AbortSignal.timeout(14_000)
  const enriched = await concurrentMap(tracks, 10, async (track, index) => {
    const edition = editions.get(track.id)
    const data = edition ? alternate.data.get(edition.id) : direct.data.get(track.id)
    const fallback = tempoEnabled && index < seeds.length + 85
      && (!hasFocusData(data, focus) || !data?.bpm || !data.key)
      ? await providers.tempo(track, fallbackSignal).catch(() => undefined)
      : undefined
    const sound = { ...fallback?.sound, ...data?.sound }
    return {
      ...track,
      duration: edition?.duration ?? track.duration,
      bpm: data?.bpm ?? fallback?.bpm,
      key: data?.key ?? fallback?.key,
      sound: Object.keys(sound).length ? sound : undefined,
      sources: [...new Set([...(track.sources ?? []), ...(edition?.sources ?? []),
        ...(data ? ['AcousticBrainz'] : []), ...(fallback ? ['GetSongBPM'] : []),
      ])],
    }
  })
  return {
    seeds: enriched.slice(0, seeds.length),
    candidates: enriched.slice(seeds.length),
    incomplete: direct.incomplete || alternate.incomplete,
  }
}

async function candidateGenres(
  providers: Providers, seeds: Track[], candidates: Track[], limit: number,
  references: Map<string, GenreInputs>, chartGenres: Map<string, Set<string>>,
) {
  if (!candidates.length) return references
  const anchors = references.size ? references
    : new Map((await referenceProfiles(providers, seeds)).map((tags, index) => [trackKey(seeds[index]), tags]))
  if (![...anchors.values()].some(tags => tags.track.length || tags.album?.length || tags.artist?.length)) return anchors

  const inspected = candidates.slice(0, Math.min(160, Math.max(45, limit * 5)))
  const profiles = await concurrentMap(inspected, 7, async (track, index) => {
    const chart = [...(chartGenres.get(trackKey(track)) ?? [])]
    const [tags, artist] = await Promise.all([
      providers.styleTags(track).catch(() => []),
      providers.artistTags(track.artist).catch(() => []),
    ])
    const album = index < 48 && !chart.length && !genreSearchTerms({ track: tags }).length
      ? await providers.albumTags(track).catch(() => [])
      : []
    return [trackKey(track), { track: tags, artist, album, chart }] as const
  })
  return new Map<string, GenreInputs>([...anchors, ...profiles])
}

async function sharedAlbums(providers: Providers, seeds: Track[], candidates: Track[], community: Map<string, Map<string, number>>) {
  const byKey = new Map(candidates.map(track => [trackKey(track), track]))
  const pairs = seeds.flatMap(seed => {
    const artist = normalize(seed.artist)
    return [...(community.get(seed.id) ?? [])].flatMap(([key, affinity]) => {
      const track = byKey.get(key)
      return track && canMatchByAlbum(affinity) && normalize(track.artist) === artist ? [{ seed, track, affinity }] : []
    })
  }).sort((a, b) => b.affinity - a.affinity).slice(0, 12)
  const inspected = uniqueTracks(pairs.flatMap(({ seed, track }) => [seed, track]))
  const albums = await concurrentMap(inspected, 6, async track =>
    [trackKey(track), await providers.album(track).catch(() => undefined)] as const)
  return new Map(albums.filter((entry): entry is readonly [string, TrackAlbum] => Boolean(entry[1])))
}

export async function generateLive(
  providers: Providers,
  seeds: Track[],
  focus: Focus,
  limit: number,
  tempoEnabled: boolean,
): Promise<Generation> {
  const notices: string[] = []
  const discovery = await discover(providers, seeds, focus === 'general').catch(error => {
    if (!(error instanceof DiscoveryUnavailableError)) throw error
    notices.push(error.message)
    return undefined
  })
  if (!discovery?.candidates.length) {
    return generateWithoutLastFm(providers, seeds, focus, limit, tempoEnabled, notices)
  }
  if (discovery.incomplete) notices.push('Last.fm no respondió para todas las referencias. Se usaron las respuestas disponibles.')

  const { candidates, community, expanded, referenceGenres, chartGenres, artistAffinities } = discovery
  const [enriched, genres, albums] = await Promise.all([
    candidates.length ? enrichTracks(providers, seeds, candidates, focus, tempoEnabled) : { seeds, candidates, incomplete: false },
    focus === 'general' ? candidateGenres(providers, seeds, candidates, limit, referenceGenres, chartGenres) : undefined,
    focus === 'general' ? sharedAlbums(providers, seeds, candidates, community) : undefined,
  ])
  if (enriched.incomplete) notices.push('AcousticBrainz respondió de forma parcial. Se usaron las grabaciones disponibles.')

  const ranking = { seeds: enriched.seeds, candidates: enriched.candidates, limit, community, expanded, artistAffinities }
  let matches = rankMatches({ ...ranking, focus, genres, albums })
  let appliedFocus = focus

  if (focus !== 'general' && !matches.length && candidates.length) {
    const [generalGenres, generalAlbums] = await Promise.all([
      candidateGenres(providers, seeds, candidates, limit, referenceGenres, chartGenres),
      sharedAlbums(providers, seeds, candidates, community),
    ])
    matches = rankMatches({ ...ranking, focus: 'general', genres: generalGenres, albums: generalAlbums })
    if (matches.length) {
      appliedFocus = 'general'
      notices.push(`No se alcanzó el 90 % en ${focusLabels[focus]}. Se muestran coincidencias por afinidad general.`)
    } else if (!enriched.seeds.some(track => hasFocusData(track, focus))) {
      notices.push(`Las fuentes no tienen datos de ${focusLabels[focus].toLowerCase()} para las referencias elegidas.`)
    }
  }

  return { seeds: enriched.seeds, focus, appliedFocus, limit, matches, compared: candidates.length, notices }
}

async function generateWithoutLastFm(
  providers: Providers, seeds: Track[], focus: Focus, limit: number, tempoEnabled: boolean, notices: string[],
): Promise<Generation> {
  const { candidates, genres, expanded, relatedArtists } = await discoverWithBrainz(providers, seeds)
  const backup = () => generateFromAlbums(providers, seeds, focus, limit, tempoEnabled, notices)
  if (!candidates.length) return backup()

  const enriched = await enrichTracks(providers, seeds, candidates, focus, tempoEnabled)
  const ranking = { ...enriched, genres, expanded, relatedArtists, limit, genreSource: 'MusicBrainz' as const }
  const sourceNotice = 'Selección con datos de MusicBrainz y ListenBrainz.'
  const matches = rankMatches({ ...ranking, focus })
  if (matches.length) return { seeds: enriched.seeds, focus, appliedFocus: focus, limit, matches,
    compared: candidates.length, notices: [sourceNotice] }

  if (focus !== 'general') {
    const general = rankMatches({ ...ranking, focus: 'general' })
    if (general.length) return { seeds: enriched.seeds, focus, appliedFocus: 'general', limit, matches: general,
      compared: candidates.length, notices: [sourceNotice, `No se alcanzó el 90 % en ${focusLabels[focus]}. Se muestran coincidencias por afinidad general.`] }
  }

  const relatedKeys = new Set([...relatedArtists.values()].flatMap(keys => [...keys]))
  const artists = new Set<string>()
  const relatedSuggestions = uniqueTracks(candidates).filter(track => {
    const artist = normalize(track.artist)
    if (!relatedKeys.has(trackKey(track)) || artists.has(artist)) return false
    artists.add(artist)
    return true
  }).slice(0, Math.min(8, limit))

  const albums = await backup().catch(error => {
    if (!(error instanceof DiscoveryUnavailableError)) throw error
    return undefined
  })
  return { seeds: enriched.seeds, focus, appliedFocus: focus, limit, matches: albums?.matches ?? [],
    compared: candidates.length + (albums?.compared ?? 0), notices: [sourceNotice],
    relatedSuggestions, albumSuggestions: albums?.albumSuggestions }
}

async function generateFromAlbums(
  providers: Providers, seeds: Track[], focus: Focus, limit: number, tempoEnabled: boolean, notices: string[],
): Promise<Generation> {
  const responses = await concurrentMap(seeds, 3, seed => providers.albumSuggestions(seed).then(
    value => ({ value }), () => ({ failed: true as const }),
  ))
  if (notices.length && responses.every(response => 'failed' in response)) {
    throw new DiscoveryUnavailableError(`${notices[0]} Tampoco pudimos consultar iTunes. Inténtalo de nuevo.`)
  }

  const references = new Set(seeds.map(recordingKey))
  const groups = responses.flatMap(response => 'value' in response && response.value ? [response.value] : [])
  const candidates = uniqueTracks(groups.flatMap(group => group.tracks))
    .filter(track => !references.has(recordingKey(track))).slice(0, 100)
  const enriched = focus !== 'general' && candidates.length
    ? await enrichTracks(providers, seeds, candidates, focus, tempoEnabled)
    : undefined
  const matches = enriched ? rankMatches({ ...enriched, focus, limit }) : []
  const seen = new Set([...references, ...matches.map(match => recordingKey(match.track))])
  let remaining = limit - matches.length
  const albumSuggestions = groups.flatMap(group => {
    const tracks = group.tracks.filter(track => {
      const key = recordingKey(track)
      if (remaining <= 0 || seen.has(key)) return false
      seen.add(key)
      remaining--
      return true
    })
    return tracks.length ? [{ ...group, tracks }] : []
  })
  return { seeds: enriched?.seeds ?? seeds, focus, appliedFocus: focus, limit, matches,
    compared: enriched?.candidates.length ?? 0, notices, albumSuggestions }
}
