import { useEffect, useState } from 'react'
import type { Track, TrackMedia } from '../shared/music'
import { trackKey } from '../shared/music'
import { api } from './api'

const pending = new Map<string, { expires: number; request: Promise<TrackMedia | null> }>()

function requestMedia(track: Track, key: string) {
  const hit = pending.get(key)
  if (hit && hit.expires > Date.now()) return hit.request
  if (pending.size >= 200) pending.delete(pending.keys().next().value!)
  const request = api.media(track).then(result => result.media).catch(error => {
    if (pending.get(key)?.request === request) pending.delete(key)
    throw error
  })
  pending.set(key, { expires: Date.now() + 300_000, request })
  return request
}

export function useTrackMedia(track: Track, enabled = true) {
  const { id, title, artist, version } = track
  const key = JSON.stringify([trackKey(track), version])
  const [result, setResult] = useState<{ key: string; media?: TrackMedia | null; failed?: boolean }>()
  useEffect(() => {
    if (!enabled || id.startsWith('demo:')) return
    let present = true
    requestMedia({ id, title, artist, version }, key).then(
      media => { if (present) setResult({ key, media }) },
      () => { if (present) setResult({ key, failed: true }) },
    )
    return () => { present = false }
  }, [id, title, artist, version, key, enabled])
  return result?.key === key ? result : undefined
}
