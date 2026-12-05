import type { Focus, Generation, Track, TrackMedia, TrackQuery } from '../shared/music'

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, options)
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(detail?.error ?? 'No se pudo conectar con MusicMatcher.')
  }
  return response.json() as Promise<T>
}

function post<T>(path: string, payload: unknown) {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export const api = {
  search: (query: string, signal: AbortSignal) =>
    request<{ tracks: Track[] }>(`/tracks?${new URLSearchParams({ q: query })}`, { signal }),
  media: ({ id, title, artist, version }: Track) =>
    post<{ media: TrackMedia | null }>('/media', { id, title, artist, version }),
  resolve: (queries: TrackQuery[]) =>
    post<{ tracks: Track[]; unresolved: TrackQuery[] }>('/resolve', { queries }),
  generate: (seeds: Track[], focus: Focus, limit: number) =>
    post<Generation>('/generate', {
      seeds: seeds.map(({ id, title, artist, duration, version }) => ({ id, title, artist, duration, version })),
      focus, limit,
    }),
}
