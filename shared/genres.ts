import { normalize } from './music.js'
import type { StyleTag } from './style.js'

const aliases: Record<string, string> = {
  rap: 'hip hop', fusion: 'jazz fusion', dreampop: 'dream pop', lofi: 'lo fi',
  'jazz hip hop': 'jazz rap', 'rhythm blues': 'r b', rnb: 'r b',
  'rhythm and blues': 'r b', electronica: 'electronic', 'drum and bass': 'drum n bass', 'jazz samba': 'samba jazz',
}

const families = [
  ['jazz funk', 'jazz fusion', 'samba jazz', 'soul jazz', 'acid jazz', 'jazz pop', 'rare groove', 'brazilian jazz'],
  ['jazz rap', 'boom bap', 'abstract hip hop', 'underground hip hop', 'east coast hip hop', 'alternative hip hop'],
  ['dream pop', 'shoegaze', 'ethereal wave', 'ambient pop', 'noise pop'],
  ['disco', 'nu disco', 'french touch', 'disco house', 'funky house', 'boogie'],
  ['neo soul', 'alternative r b', 'contemporary r b', 'sophisti pop', 'quiet storm'],
  ['synth pop', 'new wave', 'synthwave', 'electropop'],
  ['hard bop', 'bebop', 'cool jazz', 'modal jazz', 'post bop', 'straight ahead jazz'],
  ['deep house', 'garage house', 'soulful house', 'uk garage'],
  ['thrash metal', 'speed metal', 'heavy metal', 'power metal'],
  ['melodic death metal', 'death metal', 'deathgrind'],
  ['black metal', 'atmospheric black metal', 'post black metal'],
  ['reggaeton', 'latin trap', 'dembow', 'urban latino'],
  ['bossa nova', 'samba jazz', 'samba', 'mpb', 'tropicalia', 'brazilian jazz'],
]
const roots = [
  'hip hop', 'jazz', 'funk', 'soul', 'rock', 'metal', 'punk', 'pop', 'electronic',
  'house', 'techno', 'folk', 'blues', 'country', 'classical', 'ambient', 'reggae',
  'samba', 'salsa', 'flamenco', 'bachata', 'merengue', 'cumbia', 'r b', 'disco',
  'gospel', 'indie', 'industrial', 'grunge', 'afrobeat', 'gothic', 'easy listening', 'soundtrack', 'world music',
]
const rootSet = new Set(roots)
const wideSubgenres = new Set(['indie pop', 'indie rock', 'east coast hip hop', 'west coast hip hop', 'jazz pop'])
const known = new Set(families.flat())
const glossary = new Set([
  ...known, ...roots, 'trip hop', 'dub', 'grime', 'jungle', 'drum n bass', 'swing',
  'breakbeat', 'downtempo', 'chillwave', 'chillout', 'reggaeton', 'bolero', 'vallenato',
  'bluegrass', 'progressive', 'baroque', 'disco polo', 'trap', 'trance', 'k pop',
])

export type GenreScope = 'track' | 'album' | 'artist' | 'chart'
export interface GenreInputs {
  track: StyleTag[]
  album?: StyleTag[]
  artist?: StyleTag[]
  chart?: string[]
}
type GenreLabel = { name: string; score: number; scope: GenreScope }

function canonical(value: string) {
  const label = normalize(value).replace(/\bhiphop\b/g, 'hip hop')
  return aliases[label] ?? label
}

function labelRoots(name: string) {
  const words = ` ${name} `
  return roots.filter(root => words.includes(` ${root} `))
}

function isGenre(name: string) {
  if (glossary.has(name)) return true
  return name.split(' ').length <= 4 && !/\b(favou?rites?|playlist|spotify|records?|recordings?|radio|best of)\b/.test(name)
    && labelRoots(name).length > 0
}

function labelsOf(tags: StyleTag[], scope: GenreScope) {
  return tags.flatMap(tag => {
    const name = canonical(tag.name)
    if (tag.strength < 3 || !name || !(tag.isGenre || isGenre(name))) return []
    return [{ name, score: tag.strength, scope }]
  })
}

function sharesFamily(a: string, b: string) {
  return families.some(family => family.includes(a) && family.includes(b))
}

export function genreProfile(input: GenreInputs) {
  const track = labelsOf(input.track, 'track')
  const album = labelsOf(input.album ?? [], 'album')
  const authoritative = track.some(label => label.score >= 12) ? track : album
  const primary = authoritative.filter(label => label.score >= 12)
  const primaryRoots = new Set(primary.flatMap(label => labelRoots(label.name)))
  const compatible = (label: GenreLabel) => !primary.length || primary.some(entry =>
    entry.name === label.name || sharesFamily(entry.name, label.name))
    || labelRoots(label.name).some(root => primaryRoots.has(root))

  const weaker = [
    ...album.map(label => ({ ...label, score: label.score * .85 })),
    ...labelsOf(input.artist ?? [], 'artist').map(label => ({ ...label, score: label.score * .75 })),
    ...(input.chart ?? []).map(name => ({ name: canonical(name), scope: 'chart' as const, score: 38 })),
  ]
  const byLabel = new Map<string, GenreLabel>()
  for (const label of [...authoritative, ...weaker.filter(compatible)]) {
    const current = byLabel.get(label.name)
    const strongerSource = label.scope === 'track' || label.scope === 'album'
    const currentIsStrong = current?.scope === 'track' || current?.scope === 'album'
    if (!current || (label.score > current.score && (strongerSource || !currentIsStrong))) byLabel.set(label.name, label)
  }
  const labels = [...byLabel.values()].sort((a, b) => b.score - a.score)
  const strongest = primary.length ? primary : labels.filter(label => label.scope === 'artist' && label.score >= 20)
  return { labels, primaryRoots: new Set(strongest.flatMap(label => labelRoots(label.name))) }
}

function referenceSubgenres(profile: ReturnType<typeof genreProfile>) {
  const all = profile.labels.filter(label => !rootSet.has(label.name) && label.scope !== 'chart')
  const recorded = all.filter(label => label.scope === 'track' || label.scope === 'album')
  const choices = recorded.some(label => label.score >= 10) ? recorded : all
  const strongest = Math.max(0, ...choices.map(label => label.score))
  return choices.filter(label => label.score >= Math.max(6, strongest * .28))
}

export function genreSearchTerms(input: GenreInputs) {
  const genres = referenceSubgenres(genreProfile(input)).slice(0, 4)
  const terms = genres.flatMap(label => {
    const alternate = label.name === 'jazz funk' ? 'jazz-funk'
      : label.name.endsWith('hip hop') ? label.name.replace(/hip hop$/, 'hip-hop') : undefined
    return alternate ? [label.name, alternate] : [label.name]
  })
  return [...new Set(terms)].slice(0, 5)
}

const scopeLabels = { track: 'canción', album: 'álbum', artist: 'artista', chart: 'lista por género' }

export function compareGenres(reference: ReturnType<typeof genreProfile>, candidate: ReturnType<typeof genreProfile>, artistAffinity = 0, listening = 0, relatedArtist = false) {
  const referenceRoots = reference.primaryRoots
  const candidateRoots = candidate.primaryRoots
  const conflict = referenceRoots.size > 0 && candidateRoots.size > 0
    && ![...referenceRoots].some(root => candidateRoots.has(root))
  const support = relatedArtist || artistAffinity >= .38 || listening >= .13
  const specific = (label: GenreLabel) => !rootSet.has(label.name)
  const usable = (label: GenreLabel) => label.score >= (label.scope === 'artist' ? (support ? 3 : 8) : 4)
  const seedLabels = referenceSubgenres(reference).filter(usable)
  const strongest = Math.max(1, ...seedLabels.map(label => label.score))
  const foundLabels = candidate.labels.filter(label => specific(label) && usable(label))
  const foundStrongest = Math.max(1, ...foundLabels.filter(label => label.scope !== 'chart').map(label => label.score))
  let best: { value: number; description: string } | undefined
  for (const a of seedLabels) {
    for (const b of foundLabels) {
      const equal = a.name === b.name
      if ((!equal && !sharesFamily(a.name, b.name)) || conflict) continue
      // A generic groove label alone does not establish the Jazz/Funk fusion.
      if (!equal && (a.name === 'rare groove' || b.name === 'rare groove')
        && !candidateRoots.has('jazz') && !support) continue
      const primary = b.scope === 'track' || b.scope === 'album'
      const corroborated = support || primary
        || (b.scope === 'chart' && candidateRoots.size > 0)
      if (!corroborated) continue
      const salience = a.score / strongest
      const candidateSupport = b.scope === 'chart' ? 1 : Math.min(1, b.score / foundStrongest)
      const umbrella = wideSubgenres.has(a.name) || wideSubgenres.has(b.name)
      const base = equal ? (primary ? .97 : .955) : (primary ? .934 : .92)
      const value = base + .015 * salience + (support ? .005 : 0)
        - .02 * (1 - candidateSupport) - (umbrella ? .018 : 0)
      const description = equal
        ? `Subgénero compartido: ${a.name} (${scopeLabels[a.scope]} de referencia y ${scopeLabels[b.scope]} de la candidata)`
        : `Subgéneros afines: ${a.name} y ${b.name} (${scopeLabels[a.scope]} de referencia y ${scopeLabels[b.scope]} de la candidata)`
      if (!best || value > best.value) best = { value, description }
    }
  }

  // Strong Jazz and Funk labels together are evidence of the same musical blend
  // when independently supported by similar artists or shared listening.
  if ((!best || best.value < .925) && support && seedLabels.some(label => sharesFamily(label.name, 'jazz funk'))
    && candidateRoots.has('jazz') && candidateRoots.has('funk')) {
    best = { value: .925, description: 'Afinidad de género: jazz con presencia de funk y relación de escucha o de artistas' }
  }
  return { alignment: best, conflict }
}
