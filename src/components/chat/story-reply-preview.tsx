"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { isVideoMedia, resolveStorageUrl } from "@/lib/media"
import { readStoryReplyMedia } from "@/lib/story-reply"
import { contentService } from "@/services/content.service"
import type { StoryResponse } from "@/types/content.type"

export function StoryReplyPreview({ mediaUrl, isMe }: { mediaUrl?: string | null; isMe: boolean }) {
  const [open, setOpen] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [viewerFailed, setViewerFailed] = useState(false)
  const [story, setStory] = useState<StoryResponse | null>(null)
  const { mediaUrl: url, storyId } = readStoryReplyMedia(mediaUrl)

  useEffect(() => {
    if (!open || !storyId) return
    let cancelled = false

    contentService.getStory(storyId).then((result) => {
      if (cancelled) return
      setStory(result)
      void contentService.viewStory(storyId).catch(() => {})
    }).catch(() => {
      if (!cancelled) setViewerFailed(true)
    })

    return () => { cancelled = true }
  }, [open, storyId])

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setStory(null)
      setViewerFailed(false)
    }
    setOpen(nextOpen)
  }

  const fallbackClass = "max-w-full rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground"
  if ((!url || previewFailed) && !storyId) {
    return <span className={fallbackClass}>Không tải được story</span>
  }

  const previewSrc = url ? resolveStorageUrl(url) : ""
  const mediaClass = "block aspect-[2/3] w-24 max-w-full rounded-2xl bg-muted object-cover sm:w-28"
  const viewerSrc = storyId ? (story?.mediaUrl ? resolveStorageUrl(story.mediaUrl) : "") : previewSrc
  const viewerVideo = isVideoMedia(viewerSrc.split("#", 1)[0], story?.mediaType)
  const viewerTitle = story?.authorUsername ? `Story của ${story.authorUsername}` : "Story được trả lời"

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <div className={`max-w-full border-border ${isMe ? "border-r-[3px] pr-2" : "border-l-[3px] pl-2"}`}>
        <DialogTrigger asChild>
          <button
            type="button"
            aria-label="Xem story được trả lời"
            className="block max-w-full cursor-pointer rounded-2xl hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring"
          >
            {!previewSrc || previewFailed ? (
              <span className={fallbackClass}>Xem story</span>
            ) : isVideoMedia(previewSrc.split("#", 1)[0]) ? (
              <video
                src={previewSrc}
                className={mediaClass}
                muted
                playsInline
                preload="metadata"
                onError={() => setPreviewFailed(true)}
              />
            ) : (
              <img
                src={previewSrc}
                alt=""
                className={mediaClass}
                loading="lazy"
                onError={() => setPreviewFailed(true)}
              />
            )}
          </button>
        </DialogTrigger>
      </div>

      <DialogContent
        className="max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-md gap-3 overflow-y-auto rounded-2xl p-4"
        aria-describedby={undefined}
      >
        <DialogTitle className="pr-8 text-sm">{viewerTitle}</DialogTitle>
        {viewerFailed || (story && !viewerSrc) ? (
          <p className="py-8 text-center text-sm text-muted-foreground" role="status">
            Không thể mở story này.
          </p>
        ) : !viewerSrc ? (
          <div className="flex justify-center py-8" role="status" aria-label="Đang tải story">
            <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          </div>
        ) : (
          <>
            {viewerVideo ? (
              <video
                src={viewerSrc}
                aria-label={viewerTitle}
                className="mx-auto max-h-[75dvh] w-full rounded-xl bg-black object-contain"
                controls
                playsInline
                onError={() => setViewerFailed(true)}
              />
            ) : (
              <img
                src={viewerSrc}
                alt={viewerTitle}
                className="mx-auto max-h-[75dvh] w-full rounded-xl object-contain"
                onError={() => setViewerFailed(true)}
              />
            )}
            {story?.caption && <p className="whitespace-pre-wrap break-words text-sm">{story.caption}</p>}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
