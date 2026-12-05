import { AudioLines, Disc3, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Track } from '../../shared/music'
import { useTrackMedia } from '../useTrackMedia'

export function Brand() {
  return <span className="brand"><span className="brand-mark"><AudioLines size={22} strokeWidth={2.7} /></span><span>MusicMatcher<span className="brand-dot">.</span></span></span>
}

export function Cover({ track, className = '', lookup = false }: { track: Track; className?: string; lookup?: boolean }) {
  const frame = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [failedUrl, setFailedUrl] = useState<string>()
  const media = useTrackMedia(track, lookup && visible)
  const artwork = media?.media?.artwork ?? track.artwork

  useEffect(() => {
    if (!lookup || visible || !frame.current) return
    if (!('IntersectionObserver' in window)) {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVisible(true)
    }, { rootMargin: '100px' })
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [lookup, visible])

  return <span ref={frame} className={`cover ${className}`} aria-hidden="true">
    {artwork && failedUrl !== artwork
      ? <img src={artwork} alt="" loading="lazy" onError={() => setFailedUrl(artwork)} />
      : <Disc3 size={24} strokeWidth={1.6} />}
  </span>
}

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  return <dialog ref={dialog} className="dialog" aria-labelledby="dialog-title" onCancel={onClose}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="dialog-body">
      <div className="dialog-heading">
        <h2 id="dialog-title">{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Cerrar"><X size={21} /></button>
      </div>
      {children}
    </div>
  </dialog>
}

export function listeningUrl(track: Track) {
  return `https://music.youtube.com/search?q=${encodeURIComponent(`${track.title} ${track.artist}`)}`
}
