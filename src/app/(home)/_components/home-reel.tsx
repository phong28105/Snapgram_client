"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Pause, Play, Volume2, VolumeX } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

const AUTOPLAY_THRESHOLD = 0.6

function stopVideo(video: HTMLVideoElement) {
  video.pause()
  video.muted = true
}

// One observer and one playback owner for the entire Home feed.
export function useHomeReelPlayback() {
  const pathname = usePathname()
  const [activeId, setActiveId] = useState<string | null>(null)
  const videos = useRef(new Map<string, HTMLVideoElement>())
  const ids = useRef(new Map<Element, string>())
  const ratios = useRef(new Map<string, number>())
  const observer = useRef<IntersectionObserver | null>(null)
  const active = useRef<string | null>(null)
  const onHome = useRef(false)

  const select = useCallback((next: string | null) => {
    if (active.current === next) return
    const prior = active.current && videos.current.get(active.current)
    if (prior) stopVideo(prior)
    active.current = next
    setActiveId(next)
  }, [])

  const canPlay = useCallback(() => onHome.current && document.visibilityState !== "hidden", [])

  const pickVisible = useCallback(() => {
    if (!canPlay()) return select(null)
    let best: string | null = null
    let largest = AUTOPLAY_THRESHOLD
    for (const [id, ratio] of ratios.current) {
      if (ratio >= AUTOPLAY_THRESHOLD && (
        ratio > largest || (ratio === largest && (best === null || id === active.current))
      )) {
        best = id
        largest = ratio
      }
    }
    select(best)
  }, [canPlay, select])

  useLayoutEffect(() => {
    onHome.current = pathname === "/"
    pickVisible()
  }, [pathname, pickVisible])

  useEffect(() => {
    document.addEventListener("visibilitychange", pickVisible)
    if (typeof IntersectionObserver !== "undefined") {
      observer.current = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const id = ids.current.get(entry.target)
          if (id !== undefined) ratios.current.set(id, entry.isIntersecting ? entry.intersectionRatio : 0)
        }
        pickVisible()
      }, { threshold: [0, AUTOPLAY_THRESHOLD, 0.7, 0.8, 0.9, 1] })
      videos.current.forEach(video => observer.current?.observe(video))
    }
    return () => {
      document.removeEventListener("visibilitychange", pickVisible)
      observer.current?.disconnect()
      observer.current = null
      ratios.current.clear()
    }
  }, [pickVisible])

  const register = useCallback((id: string, video: HTMLVideoElement | null) => {
    const prior = videos.current.get(id)
    if (prior === video) return
    if (prior) {
      observer.current?.unobserve(prior)
      stopVideo(prior)
      ids.current.delete(prior)
      videos.current.delete(id)
      ratios.current.delete(id)
    }
    if (video) {
      video.muted = true
      videos.current.set(id, video)
      ids.current.set(video, id)
      observer.current?.observe(video)
    }
    if (active.current === id) pickVisible()
  }, [pickVisible])

  const claim = useCallback((id: string) => {
    if (!canPlay() || !videos.current.has(id)) return false
    select(id)
    return true
  }, [canPlay, select])

  const ownsPlayback = useCallback((id: string) => active.current === id && canPlay(), [canPlay])

  return { activeId, register, claim, ownsPlayback }
}

interface HomeReelProps {
  id: string
  href: string
  src?: string
  poster?: string
  active: boolean
  register: (id: string, video: HTMLVideoElement | null) => void
  claim: (id: string) => boolean
  ownsPlayback: (id: string) => boolean
}

export function HomeReel({ id, href, src, poster, active, register, claim, ownsPlayback }: HomeReelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const manuallyPaused = useRef(false)
  const playAttempt = useRef(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [failed, setFailed] = useState(false)

  const attach = useCallback((video: HTMLVideoElement | null) => {
    videoRef.current = video
    register(id, video)
  }, [id, register])

  const start = useCallback((video: HTMLVideoElement) => {
    const attempt = ++playAttempt.current
    void video.play().then(() => {
      if (!ownsPlayback(id) || manuallyPaused.current) video.pause()
    }).catch(() => {
      if (playAttempt.current === attempt && videoRef.current === video) setPlaying(false)
    })
  }, [id, ownsPlayback])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !active || failed || manuallyPaused.current || !ownsPlayback(id)) return
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    if (!motion.matches && video.paused) start(video)
  }, [active, failed, id, ownsPlayback, start])

  const togglePlayback = () => {
    const video = videoRef.current
    if (!video || failed) return
    if (!video.paused) {
      manuallyPaused.current = true
      ++playAttempt.current
      video.pause()
    } else if (claim(id)) {
      manuallyPaused.current = false
      start(video)
    }
  }

  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-[min(24rem,42svh)] overflow-hidden rounded-md bg-black">
      {src && (
        <video
          ref={attach}
          src={src}
          poster={poster}
          preload={poster ? "none" : "metadata"}
          muted={muted}
          loop
          playsInline
          aria-hidden="true"
          onPlaying={event => {
            if (!ownsPlayback(id) || manuallyPaused.current) event.currentTarget.pause()
            else setPlaying(true)
          }}
          onPause={() => setPlaying(false)}
          onVolumeChange={event => setMuted(event.currentTarget.muted)}
          onError={() => {
            register(id, null)
            setPlaying(false)
            setFailed(true)
          }}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
        />
      )}
      <Link href={href} scroll={false} aria-label="Mở Reel"
        className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white" />
      {src && !failed ? (
        <div className="absolute bottom-3 right-3 flex gap-2">
          <button type="button" aria-label={playing ? "Tạm dừng Reel" : "Phát Reel"}
            className="rounded-full bg-black/70 p-2 text-white hover:bg-black/90"
            onClick={togglePlayback}>
            {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          </button>
          <button type="button" aria-label={muted ? "Bật âm thanh" : "Tắt âm thanh"}
            className="rounded-full bg-black/70 p-2 text-white hover:bg-black/90"
            onClick={() => {
              const video = videoRef.current
              if (!video || !claim(id)) return
              video.muted = !video.muted
              setMuted(video.muted)
              if (video.paused && !manuallyPaused.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
                start(video)
              }
            }}>
            {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          </button>
        </div>
      ) : (
        <p className="pointer-events-none absolute inset-x-3 bottom-3 rounded-md bg-black/70 p-2 text-center text-xs text-white">
          Không thể phát video này.
        </p>
      )}
    </div>
  )
}
