export interface DeezerAlbum {
  id: number
  title: string
  cover_medium?: string
  artist?: { name: string }
}

export interface DeezerTrack {
  id: number
  title: string
  title_version?: string
  duration?: number
  readable?: boolean
  explicit_lyrics?: boolean
  preview?: string
  artist?: { name: string }
  album?: DeezerAlbum
}

export async function deezerJson<T>(fetcher: typeof fetch, path: string, params?: Record<string, string>) {
  const url = new URL(path, 'https://api.deezer.com')
  if (params) url.search = new URLSearchParams(params).toString()
  const response = await fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(4500) })
  if (!response.ok) throw new Error('No se pudo consultar Deezer.')
  const payload = await response.json() as T & { error?: object }
  if (payload.error) throw new Error('No se pudo consultar Deezer.')
  return payload
}
