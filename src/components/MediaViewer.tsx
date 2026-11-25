import { useEffect, useRef, useState } from 'react'
import { Minus, Plus, RotateCcw, Volume2, VolumeX, X } from 'lucide-react'

export type MediaViewerItem = {
  id: string
  src: string
  mediaKind: 'video' | 'image'
  caption: string
  author: string
  filterName: string | null
  soundSrc?: string | null
  soundTitle?: string | null
}

type MediaViewerProps = {
  items: MediaViewerItem[]
  initialIndex: number
  onClose: () => void
}

const viewerFilters: Record<string, string> = {
  Chaud: 'sepia(.22) saturate(1.2)',
  Noir: 'grayscale(1)',
  Vif: 'saturate(1.45) contrast(1.06)',
  Doux: 'brightness(1.06) saturate(.82)',
  Cinéma: 'contrast(1.12) saturate(.9) sepia(.08)',
  Froid: 'hue-rotate(12deg) saturate(1.08)',
  Doré: 'sepia(.35) saturate(1.45) contrast(1.08)',
  Mat: 'contrast(.9) brightness(1.08) saturate(.8)',
  Rétro: 'sepia(.18) hue-rotate(-8deg) saturate(.82) contrast(1.1)',
  Océan: 'hue-rotate(165deg) saturate(1.12)',
  Éclat: 'brightness(1.1) saturate(1.25) contrast(1.05)',
  Dramatique: 'contrast(1.3) saturate(1.12) brightness(.93)',
  Portrait: 'brightness(1.04) saturate(1.08) contrast(1.05)',
}

export function MediaViewer({ items, initialIndex, onClose }: MediaViewerProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const slides = useRef<Array<HTMLElement | null>>([])
  const [activeIndex, setActiveIndex] = useState(initialIndex)
  const [zoom, setZoom] = useState(1)
  const [muted, setMuted] = useState(false)

  useEffect(() => {
    window.requestAnimationFrame(() => {
      slides.current[initialIndex]?.scrollIntoView({ block: 'start' })
    })
  }, [initialIndex])

  useEffect(() => {
    const root = scroller.current
    if (!root) return
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const index = Number((entry.target as HTMLElement).dataset.viewerIndex)
        const video = entry.target.querySelector('video')
        if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
          setActiveIndex(index)
          setZoom(1)
          if (video) void video.play().catch(() => undefined)
        } else {
          video?.pause()
          const audio = entry.target.querySelector('audio')
          audio?.pause()
        }
      }
    }, { root, threshold: [0.65] })
    const slideElements = root.querySelectorAll<HTMLElement>('[data-viewer-index]')
    slideElements.forEach(slide => observer.observe(slide))
    return () => observer.disconnect()
  }, [items.length])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.target instanceof HTMLVideoElement) return
      if (event.key === 'ArrowDown') slides.current[Math.min(activeIndex + 1, items.length - 1)]?.scrollIntoView({ behavior: 'smooth' })
      if (event.key === 'ArrowUp') slides.current[Math.max(activeIndex - 1, 0)]?.scrollIntoView({ behavior: 'smooth' })
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [activeIndex, items.length, onClose])

  if (!items.length) return null

  const activeItem = items[activeIndex]
  const currentZoom = Math.min(3, Math.max(1, zoom))

  return (
    <div className="media-viewer" role="dialog" aria-modal="true" aria-label="Visionneuse des publications">
      <button className="media-viewer-close" onClick={onClose} aria-label="Fermer la visionneuse"><X size={22}/></button>
      <div className="media-viewer-scroll" ref={scroller}>
        {items.map((item, index) => (
          <section
            className="media-viewer-slide"
            key={item.id}
            data-viewer-index={index}
            ref={element => { slides.current[index] = element }}
            aria-label={`Publication ${index + 1} sur ${items.length}`}
          >
            <div className="media-viewer-stage">
              {item.mediaKind === 'video'
                ? <video
                    className="media-viewer-media"
                    src={item.src}
                    controls
                    playsInline
                    muted={muted}
                    loop
                    preload="metadata"
                    aria-label={`Vidéo de ${item.author}`}
                    style={{
                      filter: viewerFilters[item.filterName ?? ''] ?? 'none',
                      transform: `scale(${index === activeIndex ? currentZoom : 1})`,
                    }}
                  />
                : <img
                    className="media-viewer-media"
                    src={item.src}
                    alt={item.caption || `Publication de ${item.author}`}
                    style={{
                      filter: viewerFilters[item.filterName ?? ''] ?? 'none',
                      transform: `scale(${index === activeIndex ? currentZoom : 1})`,
                    }}
                  />}
              {item.soundSrc && <audio className="media-viewer-sound" src={item.soundSrc} controls preload="none" aria-label={`Écouter ${item.soundTitle ?? 'le son associé'}`}/>}
            </div>
            <div className="media-viewer-caption">
              <b>{item.author}</b>
              {item.caption && <p>{item.caption}</p>}
              <small>{index + 1} / {items.length}</small>
            </div>
          </section>
        ))}
      </div>
      <div className="media-viewer-zoom" aria-label="Commandes de zoom">
        {activeItem?.mediaKind === 'video' && <button onClick={() => setMuted(value => !value)} aria-label={muted ? 'Activer le son de la vidéo' : 'Couper le son de la vidéo'}>{muted ? <VolumeX size={17}/> : <Volume2 size={17}/>}</button>}
        <button onClick={() => setZoom(value => Math.max(1, value - 0.25))} disabled={currentZoom <= 1} aria-label="Réduire le zoom"><Minus size={18}/></button>
        <span>{Math.round(currentZoom * 100)}%</span>
        <button onClick={() => setZoom(value => Math.min(3, value + 0.25))} disabled={currentZoom >= 3} aria-label="Agrandir le zoom"><Plus size={18}/></button>
        <button onClick={() => setZoom(1)} disabled={currentZoom === 1} aria-label="Réinitialiser le zoom"><RotateCcw size={16}/></button>
      </div>
      {activeItem && <span className="media-viewer-active-kind">{activeItem.mediaKind === 'video' ? 'VIDÉO' : 'PHOTO'}</span>}
    </div>
  )
}
