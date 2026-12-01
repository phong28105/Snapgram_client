"use client"

import React, { Suspense, use, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { isAxiosError } from "axios"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  Bookmark,
  Heart,
  Loader2,
  MessageCircle,
  Music2,
  Play,
  Send,
  Volume2,
  VolumeX,
  X,
} from "lucide-react"
import { useAuth } from "@/hooks/use-auth"
import { useLoginModal } from "@/components/providers/login-modal-provider"
import { contentService } from "@/services/content.service"
import { CommentPanel } from "@/components/content/comment-panel"
import { TaggedText } from "@/components/content/tagged-text"
import { deferDialogEscapeToTagComposer } from "@/components/content/tag-composer"
import { VerifiedBadge } from "@/components/ui/verified-badge"
import { resolveStorageUrl, safePoster } from "@/lib/media"
import {
  dispatchFollowUpdated,
  formatFollowLabel,
  normalizeFollowStatus,
  updateFollowRelation,
  type FollowRelationState,
} from "@/lib/follow"
import { toast } from "sonner"
import type { PostResponse } from "@/types/content.type"

type ReelLoadError = "forbidden" | "not-found" | "network"

const REEL_LOAD_MESSAGES: Record<ReelLoadError, string> = {
  forbidden: "Bạn không có quyền xem Reel này.",
  "not-found": "Không tìm thấy Reel này.",
  network: "Không thể tải Reel. Vui lòng kiểm tra kết nối và thử lại.",
}

export default function ReelModal({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={null}>
      <ReelModalRoute params={params} />
    </Suspense>
  )
}

function ReelModalRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const commentsRequested = useSearchParams().get("comments") === "1"
  return <ReelModalContent key={id} reelId={id} commentsRequested={commentsRequested} />
}

function ReelModalContent({
  reelId,
  commentsRequested,
}: {
  reelId: string
  commentsRequested: boolean
}) {
  const router = useRouter()
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth()
  const { openLoginModal } = useLoginModal()
  const isSample = /^(?:reel|post)-\d+$/.test(reelId)

  const [postData, setPostData] = useState<PostResponse | null>(null)
  const [loadError, setLoadError] = useState<ReelLoadError | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [isLiked, setIsLiked] = useState(false)
  const [likesCount, setLikesCount] = useState(0)
  const [isBookmarked, setIsBookmarked] = useState(false)
  const [followStatus, setFollowStatus] = useState<FollowRelationState>("NONE")
  const [isFollowPending, setIsFollowPending] = useState(false)
  const [isPlaying, setIsPlaying] = useState(true)
  const [isMuted, setIsMuted] = useState(true)
  const [showComments, setShowComments] = useState(commentsRequested)
  const [commentsCount, setCommentsCount] = useState(0)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const commentsRegionRef = useRef<HTMLDivElement | null>(null)
  const commentsButtonRef = useRef<HTMLButtonElement | null>(null)
  const isReelReady = !loadError && (isSample || Boolean(postData))
  const isCommentsVisible = isReelReady && showComments

  useEffect(() => {
    setShowComments(commentsRequested)
  }, [commentsRequested])

  useEffect(() => {
    if (isCommentsVisible) commentsRegionRef.current?.focus({ preventScroll: true })
  }, [isCommentsVisible])

  useEffect(() => {
    if (isSample || isAuthLoading) return
    let cancelled = false

    async function loadReel() {
      try {
        const p = await contentService.getPost(reelId)
        if (cancelled) return
        setLoadError(null)
        setPostData(p)
        setIsLiked(Boolean(p.likedByMe))
        setLikesCount(p.likeCount ?? 0)
        setIsBookmarked(Boolean(p.savedByMe))
        setCommentsCount(p.commentCount ?? 0)

        if (isAuthenticated) {
          contentService
            .interactPost(reelId, { type: "VIEW", watchTimeRatio: 0.9 })
            .catch(() => {})

          if (p.authorId) {
            contentService
              .getFollowStatus(p.authorId)
              .then((st) => {
                if (!cancelled) setFollowStatus(normalizeFollowStatus(st))
              })
              .catch(() => {})
          }
        } else {
          setFollowStatus("NONE")
        }
      } catch (error) {
        if (cancelled) return
        const status = isAxiosError(error) ? error.response?.status : undefined
        setPostData(null)
        setLoadError(status === 403 ? "forbidden" : status === 404 ? "not-found" : "network")
      }
    }

    void loadReel()
    return () => {
      cancelled = true
    }
  }, [reelId, isSample, isAuthLoading, isAuthenticated, loadAttempt])

  const handleCloseComments = () => {
    setShowComments(false)
    requestAnimationFrame(() => commentsButtonRef.current?.focus({ preventScroll: true }))
  }

  const handleCommentMutation = (delta: 1 | -1) => {
    setCommentsCount((count) => Math.max(0, count + delta))
    window.dispatchEvent(new CustomEvent("snapgram:reel-comments-changed", { detail: { postId: reelId } }))
  }

  const requireAuth = (action: () => void) => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }
    action()
  }

  const handleToggleLike = () => {
    requireAuth(async () => {
      const prevLiked = isLiked
      const prevCount = likesCount
      const next = !isLiked
      setIsLiked(next)
      setLikesCount((prev) => (next ? prev + 1 : Math.max(0, prev - 1)))

      if (!isSample) {
        try {
          if (next) {
            await contentService.interactPost(reelId, { type: "LIKE" })
          } else {
            await contentService.unlikePost(reelId)
          }
        } catch {
          setIsLiked(prevLiked)
          setLikesCount(prevCount)
          toast.error("Không thể cập nhật lượt thích.")
        }
      }
    })
  }

  const handleToggleFollow = () => {
    requireAuth(async () => {
      const authorId = postData?.authorId
      if (!authorId || isFollowPending) return
      const prevStatus = followStatus
      setIsFollowPending(true)
      try {
        const nextStatus = await updateFollowRelation(authorId, prevStatus)
        setFollowStatus(nextStatus)
        dispatchFollowUpdated({
          userId: authorId,
          status: nextStatus,
          prevStatus,
          source: "reel-modal",
        })
      } catch {
        toast.error(
          prevStatus === "NONE" ? "Không thể theo dõi người dùng này." : "Không thể bỏ theo dõi."
        )
      } finally {
        setIsFollowPending(false)
      }
    })
  }

  const handleToggleBookmark = () => {
    requireAuth(async () => {
      const prev = isBookmarked
      const next = !isBookmarked
      setIsBookmarked(next)
      if (!isSample) {
        try {
          if (next) {
            await contentService.savePost(reelId)
            toast.success("Đã lưu vào danh mục của bạn!")
          } else {
            await contentService.unsavePost(reelId)
            toast.success("Đã bỏ lưu Reel.")
          }
        } catch {
          setIsBookmarked(prev)
          toast.error("Không thể cập nhật trạng thái lưu.")
        }
      } else {
        toast.success(next ? "Đã lưu vào danh mục của bạn!" : "Đã bỏ lưu Reel.")
      }
    })
  }

  const handleShare = async () => {
    const url = `${window.location.origin}/reel/${encodeURIComponent(reelId)}`
    if (!isSample && isAuthenticated) {
      contentService.interactPost(reelId, { type: "SHARE" }).catch(() => {})
    }
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "Snapgram Reel", url })
        return
      } catch {
        // huỷ -> fallback copy
      }
    }
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url)
        toast.success("Đã sao chép liên kết Reel!")
      } catch {
        toast.error("Không thể sao chép liên kết Reel.")
      }
    }
  }

  const authorName =
    postData?.authorId && user?.id === postData.authorId
      ? user.username
      : postData?.authorUsername || (
        postData?.authorId ? `user_${postData.authorId.slice(0, 8)}` : isSample ? "street_vibes" : "snapgram_user"
      )
  const authorAvatar = resolveStorageUrl(
    postData?.authorId && user?.id === postData.authorId && user.avatarUrl
      ? user.avatarUrl
      : postData?.authorAvatarUrl || "/profile.jpg"
  )
  const mediaUrl = resolveStorageUrl(
    postData?.mediaItems?.[0]?.mediaUrl || postData?.mediaUrl,
    isSample ? "/auth-image-1.webp" : ""
  )
  const rawThumb = postData?.mediaItems?.[0]?.thumbnailUrl
  const mediaPoster = safePoster(
    rawThumb ? resolveStorageUrl(rawThumb) : undefined,
    mediaUrl
  )

  // Đồng bộ trạng thái play/pause của state với thẻ <video>
  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    if (isPlaying) {
      el.play().catch(() => {})
    } else {
      el.pause()
    }
  }, [isPlaying, mediaUrl, isReelReady])

  const caption = postData?.caption ?? (
    isSample ? "Nhịp sống về đêm qua ống kính góc rộng 🌃✨ #snapgram #reels" : ""
  )

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) router.back()
      }}
    >
      <DialogContent
        hideCloseButton
        aria-describedby={undefined}
        onEscapeKeyDown={deferDialogEscapeToTagComposer}
        className={`flex h-[calc(100dvh-24px)] max-h-[720px] w-[calc(100%-24px)] gap-0 overflow-hidden rounded-2xl border-border bg-black p-0 shadow-2xl sm:rounded-2xl ${
          isCommentsVisible ? "max-w-[420px] md:max-w-[800px] landscape:max-w-[800px]" : "max-w-[420px]"
        }`}
      >
        <DialogTitle className="sr-only">Reel {reelId}</DialogTitle>

        <div className={`relative flex min-w-0 flex-1 select-none items-center justify-center text-white ${
          isCommentsVisible ? "invisible md:visible landscape:visible" : ""
        }`}>
          <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
            {isReelReady && mediaUrl && (
              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                className="p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition backdrop-blur-sm"
                aria-label="Âm thanh"
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => router.back()}
              className="p-2 rounded-full bg-black/50 text-white hover:bg-black/70 transition backdrop-blur-sm"
              aria-label="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!isReelReady ? (
            <div className="max-w-xs space-y-3 px-6 text-center text-sm">
              {loadError ? (
                <>
                  <p role="alert">{REEL_LOAD_MESSAGES[loadError]}</p>
                  {loadError === "network" && (
                    <button
                      type="button"
                      className="rounded-md bg-white px-4 py-2 font-semibold text-black hover:bg-white/90"
                      onClick={() => {
                        setLoadError(null)
                        setLoadAttempt((attempt) => attempt + 1)
                      }}
                    >
                      Thử lại
                    </button>
                  )}
                </>
              ) : (
                <div role="status" className="flex items-center justify-center gap-2">
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                  Đang tải Reel…
                </div>
              )}
            </div>
          ) : (
            <>
              {mediaUrl ? (
                <video
                  ref={videoRef}
                  src={mediaUrl}
                  poster={mediaPoster}
                  autoPlay
                  loop
                  muted={isMuted}
                  playsInline
                  preload="metadata"
                  className="h-full w-full object-contain"
                  onClick={() => setIsPlaying((p) => !p)}
                />
              ) : (
                <p className="px-6 text-center text-sm">Reel này không có video.</p>
              )}

              {mediaUrl && !isPlaying && (
                <div className="absolute inset-0 bg-black/30 flex items-center justify-center pointer-events-none">
                  <div className="p-4 rounded-full bg-black/60 text-white backdrop-blur-sm animate-in zoom-in-75">
                    <Play className="w-8 h-8 fill-white" />
                  </div>
                </div>
              )}

              {/* Bottom Caption & Author */}
              <div className="absolute bottom-0 inset-x-0 p-4 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white space-y-2.5 z-10 pr-16">
                <div className="flex items-center gap-2">
                  <Link href={`/u/${authorName}`} onClick={() => router.back()}>
                    <img
                      src={authorAvatar}
                      alt={authorName}
                      className="w-8 h-8 rounded-full object-cover border border-white/60 p-0.5"
                    />
                  </Link>
                  <Link
                    href={`/u/${authorName}`}
                    onClick={() => router.back()}
                    className="font-semibold text-xs hover:underline"
                  >
                    {authorName}
                  </Link>
                  <VerifiedBadge
                    verified={
                      postData?.authorId && user?.id === postData.authorId
                        ? user.verified
                        : postData?.authorVerified
                    }
                    verifiedUntil={
                      postData?.authorId && user?.id === postData.authorId
                        ? user.verifiedUntil
                        : postData?.authorVerifiedUntil
                    }
                    size={11}
                  />
                  {user?.username?.toLowerCase() !== authorName.toLowerCase() && (
                    <button
                      type="button"
                      onClick={handleToggleFollow}
                      disabled={isFollowPending}
                      className={`text-xs font-semibold px-2 py-0.5 rounded border transition disabled:opacity-60 ${
                        followStatus !== "NONE"
                          ? "border-white/40 bg-white/15 text-white hover:bg-white/25"
                          : "border-white/40 text-white hover:bg-white/20"
                      }`}
                    >
                      {formatFollowLabel(followStatus)}
                    </button>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-white/90 line-clamp-2">
                  <TaggedText text={caption} fromInterceptedRoute />
                </p>

                <div className="flex items-center gap-2 text-[11px] text-white/80">
                  <Music2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Âm thanh gốc - {authorName}</span>
                </div>
              </div>

              {/* Right Action Bar */}
              <div className="absolute right-3 bottom-8 flex flex-col items-center gap-4 text-white z-20 [@media(max-height:500px)]:bottom-4 [@media(max-height:500px)]:gap-2">
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={handleToggleLike}
                    className="p-2.5 rounded-full bg-black/40 hover:bg-black/60 active:scale-125 transition"
                  >
                    <Heart
                      className={`w-6 h-6 ${
                        isLiked ? "text-rose-500 fill-rose-500" : "text-white"
                      }`}
                    />
                  </button>
                  <span className="text-[10px] font-semibold">
                    {likesCount.toLocaleString("vi-VN")}
                  </span>
                </div>

                <div className="flex flex-col items-center gap-1">
                  <button
                    ref={commentsButtonRef}
                    type="button"
                    onClick={() => {
                      if (showComments) handleCloseComments()
                      else setShowComments(true)
                    }}
                    className={`p-2.5 rounded-full transition ${
                      showComments ? "bg-white/25" : "bg-black/40 hover:bg-black/60"
                    }`}
                    aria-label="Xem bình luận"
                    aria-expanded={showComments}
                  >
                    <MessageCircle className="w-6 h-6 -rotate-90" />
                  </button>
                  <span className="text-[10px] font-semibold">
                    {commentsCount}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleShare}
                  aria-label="Chia sẻ Reel"
                  className="p-2.5 rounded-full bg-black/40 hover:bg-black/60 transition"
                >
                  <Send className="w-5 h-5 -rotate-12" />
                </button>

                <button
                  type="button"
                  onClick={handleToggleBookmark}
                  className="p-2.5 rounded-full bg-black/40 hover:bg-black/60 transition"
                >
                  <Bookmark
                    className={`w-5 h-5 ${
                      isBookmarked ? "fill-white text-white" : "text-white"
                    }`}
                  />
                </button>
              </div>
            </>
          )}
        </div>

        {isCommentsVisible && (
          <div
            ref={commentsRegionRef}
            tabIndex={-1}
            role="region"
            aria-label="Bình luận"
            className="absolute inset-0 z-30 min-w-0 shrink-0 bg-background outline-none md:static md:w-[360px] md:border-l md:border-border landscape:static landscape:w-[min(56%,360px)] landscape:border-l landscape:border-border"
          >
            <CommentPanel
              postId={reelId}
              fromInterceptedRoute
              postAuthorId={postData?.authorId}
              onMutationSuccess={handleCommentMutation}
              onClose={handleCloseComments}
              className="h-full w-full rounded-none border-0"
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
