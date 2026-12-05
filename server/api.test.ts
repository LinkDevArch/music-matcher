import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import express from 'express'
import { lastFmId } from '../shared/music.js'
import type { Generation, Track } from '../shared/music.js'
import { createApi } from './api.js'

const seedId = '11111111-1111-4111-8111-111111111111'
const candidateId = '22222222-2222-4222-8222-222222222222'
const seedEdition = '33333333-3333-4333-8333-333333333333'
const candidateEdition = '44444444-4444-4444-8444-444444444444'

async function withApi(fetcher: typeof fetch, work: (base: string) => Promise<void>, lastFmKey = 'lastfm-fixture') {
  const app = express()
  app.use('/api', createApi({ LASTFM_API_KEY: lastFmKey, GETSONGBPM_API_KEY: 'tempo-fixture' }, fetcher))
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    await work(`http://127.0.0.1:${address.port}/api`)
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

function post(base: string, route: string, payload: object) {
  return fetch(base + route, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  })
}

const seed: Track = { id: seedId, title: 'First Song', artist: 'First Artist' }
const candidate = { name: 'Second Song', artist: { name: 'Second Artist' }, mbid: candidateId, match: '.99' }

test('Last.fm Pro rejection keeps search and verified album discovery available', async () => {
  const reference = { title: 'フィジーSunburst', artist: 'Webinar™' }
  const original = { kind: 'song', trackId: 1, trackName: reference.title, artistName: reference.artist,
    collectionId: 20, collectionName: 'Original album', trackTimeMillis: 150_000 }
  const other = { ...original, trackId: 2, trackName: 'Aqua' }
  let lastFmCalls = 0
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'ws.audioscrobbler.com') {
      lastFmCalls++
      return Response.json({ error: 33 }, { status: 403 })
    }
    if (url.hostname === 'musicbrainz.org') return Response.json({ recordings: [] })
    assert.equal(url.hostname, 'itunes.apple.com')
    if (url.pathname === '/search') return Response.json({ results: [original] })
    if (url.searchParams.get('id') === '1') return Response.json({ results: [original] })
    assert.equal(url.searchParams.get('id'), '20')
    return Response.json({ results: [original, other, { ...other, trackId: 3, artistName: 'Another artist' },
      { ...other, trackId: 4, trackName: 'Another track', collectionId: 21 }] })
  }

  await withApi(mockFetch, async base => {
    const response = await post(base, '/generate', { seeds: [{ ...reference, id: lastFmId(reference) }], focus: 'general', limit: 25 })
    assert.equal(response.status, 200)
    const generated = await response.json() as Generation
    assert.ok(generated.notices.some(notice => notice.includes('Last.fm requiere Pro')))
    assert.deepEqual(generated.matches, [])
    assert.equal(generated.albumSuggestions?.[0].title, 'Original album')
    assert.deepEqual(generated.albumSuggestions?.[0].tracks.map(track => track.title), ['Aqua'])

    const search = await fetch(`${base}/tracks?${new URLSearchParams({ q: reference.title })}`)
    const { tracks } = await search.json() as { tracks: Track[] }
    assert.equal(search.status, 200)
    assert.equal(tracks[0].id, 'itunes:1')
    const selected = await post(base, '/generate', { seeds: [tracks[0]], focus: 'general', limit: 1 })
    assert.equal(selected.status, 200)
    assert.equal(lastFmCalls, 1)
  })
})

test('without a Last.fm key, ListenBrainz discovers candidates and verified release genres qualify them', async () => {
  const artistId = '55555555-5555-4555-8555-555555555555'
  const relatedId = '66666666-6666-4666-8666-666666666666'
  const genre = (tag: string) => ({ tag, genre_mbid: '77777777-7777-4777-8777-777777777777', count: 3 })
  const row = (name: string, artist: string, id: string, tags: string[]) => ({
    recording: { name }, artist: { name: artist, artists: [{ name: artist, artist_mbid: id }] },
    tag: { recording: tags.map(genre) },
  })
  const recordings = new Map([
    [seedId, row(seed.title, seed.artist, artistId, [])],
    [candidateId, row('Aligned subgenre', 'Related Artist', relatedId, ['hip hop', 'jazz rap'])],
    [seedEdition, row('Only broad genre', 'Related Artist', relatedId, ['hip hop'])],
    [candidateEdition, row('Incompatible style', 'Related Artist', relatedId, ['metal', 'thrash metal'])],
  ])
  let lastFmCalls = 0
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'ws.audioscrobbler.com') lastFmCalls++
    if (url.pathname === '/1/metadata/recording/') {
      return Response.json(Object.fromEntries(url.searchParams.get('recording_mbids')!.split(',')
        .map(id => [id, recordings.get(id)])))
    }
    if (url.pathname === `/1/lb-radio/artist/${artistId}`) return Response.json({
      [relatedId]: [candidateId, seedEdition, candidateEdition].map(recording_mbid => ({ recording_mbid })),
    })
    if (url.pathname === `/ws/2/recording/${seedId}`) return Response.json({ releases: [
      { status: 'Official', 'release-group': { id: seedEdition, 'secondary-types': [] } },
      { status: 'Official', 'release-group': { id: candidateEdition, 'secondary-types': ['Compilation'] } },
    ] })
    if (url.pathname === `/ws/2/release-group/${seedEdition}`) return Response.json({
      genres: ['hip hop', 'jazz rap'].map(name => ({ name, id: genre(name).genre_mbid, count: 4 })),
    })
    return Response.json({})
  }

  await withApi(mockFetch, async base => {
    const response = await post(base, '/generate', { seeds: [seed], focus: 'general', limit: 5 })
    assert.equal(response.status, 200)
    const result = await response.json() as Generation
    assert.equal(lastFmCalls, 0)
    assert.equal(result.compared, 3)
    assert.deepEqual(result.matches.map(match => match.track.title), ['Aligned subgenre'])
    const [match] = result.matches
    assert.ok(match.score >= 90)
    assert.ok(match.reasons.some(reason => reason.includes('álbum de referencia')))
    assert.ok(match.reasons.includes('Artistas relacionados en ListenBrainz'))
    assert.deepEqual(new Set(match.sources), new Set(['MusicBrainz', 'ListenBrainz']))
  }, '')
})

test('default search and import are remote and Sound uses compatible MusicBrainz editions', async () => {
  let musicBrainzAttempts = 0
  const mockFetch: typeof fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'musicbrainz.org') {
      if (++musicBrainzAttempts === 1) return Response.json({}, { status: 503 })
      return Response.json({ recordings: [
        { id: seedEdition, title: seed.title, length: 120000, disambiguation: 'explicit', 'artist-credit': [{ name: seed.artist }] },
        { id: candidateEdition, title: candidate.name, length: 118000, 'artist-credit': [{ name: candidate.artist.name }] },
      ] })
    }
    if (url.hostname === 'ws.audioscrobbler.com') {
      assert.equal(url.searchParams.get('api_key'), 'lastfm-fixture')
      switch (url.searchParams.get('method')) {
        case 'track.search':
          return Response.json({ results: { trackmatches: { track: [{ name: seed.title, artist: seed.artist, mbid: seed.id }] } } })
        case 'artist.gettoptracks':
          return Response.json({ toptracks: { track: [] } })
        case 'track.getinfo':
          return Response.json({ track: { name: seed.title, artist: { name: seed.artist }, mbid: seed.id, duration: 120000 } })
        case 'track.getsimilar':
          return Response.json({ similartracks: { track: [candidate] } })
        default:
          throw new Error('Unexpected Last.fm request')
      }
    }
    if (url.hostname === 'acousticbrainz.org') {
      const ids = url.searchParams.get('recording_ids')?.split(';')
      if (ids?.includes(seedId)) return Response.json({})
      assert.deepEqual(ids, [seedEdition, candidateEdition])
      return Response.json({
        [seedEdition]: { 0: { rhythm: { bpm: 120, onset_rate: 4 }, lowlevel: { dynamic_complexity: 8 }, tonal: { key_key: 'A', key_scale: 'minor' } } },
        [candidateEdition]: { 0: { rhythm: { onset_rate: 4.1 }, lowlevel: { dynamic_complexity: 8.2 }, tonal: { key_key: 'A', key_scale: 'minor' } } },
      })
    }
    assert.equal(url.hostname, 'api.getsong.co')
    assert.equal(new Headers(options?.headers).get('X-API-KEY'), 'tempo-fixture')
    return Response.json({ search: [{ title: candidate.name, artist: candidate.artist, tempo: '121' }] })
  }
  await withApi(mockFetch, async base => {
    const search = await fetch(`${base}/tracks?q=First%20Song`)
    assert.equal(search.status, 200)
    const { tracks } = await search.json()
    assert.equal(tracks[0].id, seedId)
    assert.equal(tracks[0].sources[0], 'Last.fm')

    const resolve = await post(base, '/resolve', { queries: [{ title: seed.title, artist: seed.artist }] })
    assert.equal((await resolve.json()).tracks[0].duration, 120)

    assert.equal((await post(base, '/generate', { seeds: tracks, focus: 'general', limit: 51 })).status, 400)
    assert.equal((await post(base, '/generate', { seeds: [{ ...seed, id: 'demo:1' }], focus: 'general', limit: 1 })).status, 400)

    const generated = await post(base, '/generate', { seeds: tracks, focus: 'sound', limit: 50 })
    assert.equal(generated.status, 200)
    const { matches, appliedFocus } = await generated.json() as Generation
    assert.equal(appliedFocus, 'sound')
    assert.equal(matches.length, 1)
    assert.equal(matches[0].track.id, candidateId)
    assert.equal(matches[0].track.bpm, 121)
    assert.ok(matches[0].score >= 90)
    assert.ok(matches[0].reasons.some(reason => reason.startsWith('Perfil sonoro')))
    assert.deepEqual(new Set(matches[0].sources), new Set(['MusicBrainz', 'Last.fm', 'AcousticBrainz', 'GetSongBPM']))
    assert.equal(musicBrainzAttempts, 2)
  })
})

test('Sound identifies a general fallback when no acoustic data is available', async () => {
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'ws.audioscrobbler.com') return Response.json({ similartracks: { track: [candidate] } })
    return Response.json({})
  }
  await withApi(mockFetch, async base => {
    const response = await post(base, '/generate', { seeds: [seed], focus: 'sound', limit: 25 })
    assert.equal(response.status, 200)
    const { matches, focus, appliedFocus, notices } = await response.json() as Generation
    assert.equal(focus, 'sound')
    assert.equal(appliedFocus, 'general')
    assert.equal(matches[0].score, 99)
    assert.ok(notices.some(notice => notice.includes('afinidad general')))
  })
})

test('General discovers and qualifies several tracks through verified style and remote search expansion', async () => {
  const direct = { ...candidate, match: '.32' }
  const connected = { name: 'Related Song', artist: { name: 'Third Artist' }, match: '.48' }
  const fromTag = { name: 'Tag discovery', artist: { name: 'Fourth Artist' } }
  const broad = { name: 'Only broad genre', artist: { name: 'Fifth Artist' }, match: '.35' }

  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname !== 'ws.audioscrobbler.com') return Response.json({})
    switch (url.searchParams.get('method')) {
      case 'track.getsimilar':
        return Response.json({ similartracks: { track: url.searchParams.get('track') === seed.title
          ? [broad, direct]
          : [connected] } })
      case 'track.gettoptags':
        return Response.json({ toptags: { tag: url.searchParams.get('track') === broad.name
          ? [{ name: 'hip hop', count: 100 }]
          : [{ name: 'Hip Hop', count: 100 }, { name: 'Jazz Rap', count: 25 }] } })
      case 'tag.gettoptracks':
        assert.equal(url.searchParams.get('tag'), 'jazz rap')
        return Response.json({ tracks: { track: [fromTag] } })
      default:
        throw new Error('Unexpected Last.fm request')
    }
  }

  await withApi(mockFetch, async base => {
    const response = await post(base, '/generate', { seeds: [seed], focus: 'general', limit: 3 })
    assert.equal(response.status, 200)
    const result = await response.json() as Generation
    assert.equal(result.compared, 4)
    assert.deepEqual(new Set(result.matches.map(match => match.track.title)), new Set([direct.name, connected.name, fromTag.name]))
    assert.ok(result.matches.every(match => match.score >= 90 && match.reasons.includes('Etiquetas compartidas: hip hop, jazz rap')))
  })
})

test('media rejects instrumentals, resolves the original album, and returns the official player', async () => {
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'ws.audioscrobbler.com') {
      assert.equal(url.searchParams.get('method'), 'track.getinfo')
      return Response.json({ track: {
        name: seed.title, artist: { name: seed.artist }, album: { title: 'Original Album', artist: seed.artist },
      } })
    }
    assert.equal(url.hostname, 'api.deezer.com')
    if (url.pathname === '/search') return Response.json({ data: [{
      id: 10, title: seed.title, artist: { name: seed.artist }, album: { title: 'Original Album Instrumentals' },
      readable: true, preview: 'https://preview.dzcdn.net/instrumental.mp3',
    }] })
    const release = { id: 15, title: 'Original Album', artist: { name: seed.artist } }
    if (url.pathname === '/search/album') return Response.json({ data: [release] })
    assert.equal(url.pathname, '/album/15')
    return Response.json({
      ...release, cover_medium: 'https://e-cdns-images.dzcdn.net/images/cover/official/250x250.jpg',
      tracks: { data: [{
        id: 21, title: seed.title, artist: { name: seed.artist }, readable: true,
        preview: 'https://preview.dzcdn.net/official.mp3',
      }] },
    })
  }
  await withApi(mockFetch, async base => {
    const response = await post(base, '/media', seed)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      media: {
        album: 'Original Album',
        artwork: 'https://e-cdns-images.dzcdn.net/images/cover/official/250x250.jpg',
        providerUrl: 'https://www.deezer.com/track/21',
        previewUrl: 'https://widget.deezer.com/widget/light/track/21',
      },
    })
  })
})

test('media retains the verified cover when a track has no playable preview', async () => {
  const mockFetch: typeof fetch = async () => Response.json({ data: [{
    id: 41, title: seed.title, artist: { name: seed.artist }, readable: false,
    preview: 'https://preview.dzcdn.net/restricted.mp3',
    album: { title: 'Original Album', cover_medium: 'https://e-cdns-images.dzcdn.net/images/cover/official/250x250.jpg' },
  }] })
  await withApi(mockFetch, async base => {
    const response = await post(base, '/media', seed)
    assert.equal(response.status, 200)
    const { media } = await response.json()
    assert.ok(media.artwork)
    assert.equal(media.previewUrl, undefined)
  })
})

test('a recording alias can use album genre and discover an artist beyond the track chart', async () => {
  const wanted = { ...seed, title: 'October', artist: 'Reference Artist' }
  const remote = { name: 'Good Groove', artist: { name: 'Jazz Group' }, mbid: candidateId }
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname !== 'ws.audioscrobbler.com') return Response.json({})
    const tags = (rows: string[]) => Response.json({ toptags: { tag: rows.map((name, i) => ({ name, count: 100 - i * 40 })) } })
    switch (url.searchParams.get('method')) {
      case 'track.getsimilar':
        return Response.json({ similartracks: { track: [] } })
      case 'track.gettoptags':
        return tags([])
      case 'track.getinfo':
        return Response.json({ track: {
          name: url.searchParams.get('artist') === wanted.artist ? 'October 1971' : remote.name,
          artist: { name: url.searchParams.get('artist') },
          album: { title: 'Jazz Record', artist: url.searchParams.get('artist') },
        } })
      case 'album.gettoptags':
        return tags(url.searchParams.get('artist') === wanted.artist ? ['Jazz', 'Jazz-Funk'] : ['Jazz-Funk', 'Jazz'])
      case 'artist.gettoptags':
        return tags(url.searchParams.get('artist') === wanted.artist ? ['Post-Punk'] : ['Jazz-Funk', 'Jazz'])
      case 'artist.getsimilar':
        return Response.json({ similarartists: { artist: [{ name: remote.artist.name, match: '.76' }] } })
      case 'artist.gettoptracks':
        return Response.json({ toptracks: { track: [remote] } })
      case 'tag.gettoptracks':
        return Response.json({ tracks: { track: [] } })
      default:
        throw new Error('Unexpected Last.fm request')
    }
  }
  await withApi(mockFetch, async base => {
    const response = await post(base, '/generate', { seeds: [wanted], focus: 'general', limit: 25 })
    assert.equal(response.status, 200)
    const result = await response.json() as Generation
    assert.equal(result.matches[0].track.title, remote.name)
    assert.ok(result.matches[0].reasons.some(reason => reason.includes('álbum de referencia')))
    assert.ok(result.matches[0].score >= 90)
  })
})

test('search separates title and artist when a pasted credit matches an unrelated upload', async () => {
  const searches: [string | null, string | null][] = []
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    assert.equal(url.hostname, 'ws.audioscrobbler.com')
    const title = url.searchParams.get('track')
    const artist = url.searchParams.get('artist')
    if (url.searchParams.get('method') === 'artist.gettoptracks') return Response.json({ toptracks: { track: [] } })
    searches.push([title, artist])
    const rows = title === 'First Artist First Song'
      ? [{ name: 'First Artist - First Song', artist: 'Uploader', listeners: '9000000' }]
      : title === seed.title && artist === seed.artist
        ? [{ name: seed.title, artist: seed.artist, mbid: seed.id, listeners: '100' }]
        : []
    return Response.json({ results: { trackmatches: { track: rows } } })
  }

  await withApi(mockFetch, async base => {
    const response = await fetch(`${base}/tracks?${new URLSearchParams({ q: 'First Artist First Song' })}`)
    assert.equal(response.status, 200)
    const { tracks } = await response.json()
    assert.deepEqual(tracks, [{ ...seed, sources: ['Last.fm'] }])
    assert.ok(searches.some(([title, artist]) => title === seed.title && artist === seed.artist))
  })
})

test('a literal two-word title outranks a partial title inferred from an artist split', async () => {
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    assert.equal(url.hostname, 'ws.audioscrobbler.com')
    if (url.searchParams.get('method') === 'artist.gettoptracks') return Response.json({ toptracks: { track: [] } })
    const title = url.searchParams.get('track')
    const artist = url.searchParams.get('artist')
    const rows = title === 'Space Song' && !artist
      ? [{ name: 'Space Song', artist: 'Beach House', mbid: seedId, listeners: '1000000' }]
      : title === 'Song' && artist === 'Space'
        ? [{ name: 'Song for You', artist: 'Space', listeners: '200' }]
        : []
    return Response.json({ results: { trackmatches: { track: rows } } })
  }
  await withApi(mockFetch, async base => {
    const response = await fetch(`${base}/tracks?${new URLSearchParams({ q: 'Space Song' })}`)
    assert.equal(response.status, 200)
    const { tracks } = await response.json()
    assert.equal(tracks[0].artist, 'Beach House')
    assert.equal(tracks[0].title, 'Space Song')
  })
})

test('an ambiguous title surfaces the vocal recording from Deezer without Last.fm', async () => {
  const song = { id: 100, title: 'Doomsday', artist: { name: 'MF DOOM' }, duration: 298,
    preview: 'https://audio.example/preview', album: { id: 200, title: 'Operation: Doomsday' } }
  const instrumental = { ...song, id: 101, title: 'Doomsday (Instrumental)' }
  const mockFetch: typeof fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'musicbrainz.org') return Response.json({ recordings: [
      { id: seedId, title: song.title, 'artist-credit': [{ name: 'Unrelated Artist' }], length: 200_000 },
    ] })
    if (url.hostname === 'itunes.apple.com') return Response.json({ results: [
      { kind: 'song', trackId: 102, trackName: instrumental.title, artistName: 'MF DOOM', trackTimeMillis: 298_000 },
    ] })
    assert.equal(url.hostname, 'api.deezer.com')
    if (url.pathname === '/track/100') return Response.json(song)
    assert.equal(url.pathname, '/search')
    return Response.json({ data: [song, instrumental] })
  }
  await withApi(mockFetch, async base => {
    for (const q of ['doomsday', 'Doomsday de MF DOOM', 'MF DOOM Doomsday']) {
      const response = await fetch(`${base}/tracks?${new URLSearchParams({ q })}`)
      assert.equal(response.status, 200)
      const { tracks } = await response.json() as { tracks: Track[] }
      assert.equal(tracks[0].id, 'deezer:100')
      assert.equal(tracks[0].title, 'Doomsday')
      assert.equal(tracks[0].artist, 'MF DOOM')
      assert.equal(tracks.filter(track => track.title === instrumental.title).length, 1)
    }
    const response = await post(base, '/media', { id: 'deezer:100', title: song.title, artist: song.artist.name })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).media.providerUrl, 'https://www.deezer.com/track/100')
  }, '')
})
