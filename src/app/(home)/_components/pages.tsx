"use client"

import React, { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import TimeAgo from "@/components/ui/time-ago"
import { BsThreeDots } from "react-icons/bs"
import {
  Bookmark,
  Camera,
  Compass,
  Flag,
  FolderPlus,
  Heart,
  Loader2,
  MessageCircle,
  Pencil,
  Play,
  Send,
  Smile,
  Trash2,
} from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/use-auth"
import { useLoginModal } from "@/components/providers/login-modal-provider"
import { contentService } from "@/services/content.service"
import { getErrorMessage } from "@/lib/api"
import { EditPostDialog } from "@/components/content/edit-post-dialog"
import { ReportDialog } from "@/components/content/report-dialog"
import { toast } from "sonner"
import type { CollectionResponse, CommentMediaType, ContentVisibility, PostResponse } from "@/types/content.type"
import { PostMediaCarousel } from "@/components/content/post-media-carousel"
import { AuthorBadge } from "@/components/content/author-badge"
import { TagComposer } from "@/components/content/tag-composer"
import { TaggedText } from "@/components/content/tagged-text"
import { VerifiedBadge } from "@/components/ui/verified-badge"
import { MediaPicker, type PickedMedia } from "@/components/ui/media-picker"
import { UploadProgressCard } from "@/components/ui/upload-progress-card"
import { useMediaUpload } from "@/hooks/use-media-upload"
import { isVideoMedia, resolveStorageUrl, safePoster } from "@/lib/media"
import { FeedSkeleton } from "@/components/content/post-skeleton"

interface CommentItem {
  id: string
  username: string
  text: string
  mediaUrl?: string
  mediaType?: CommentMediaType
  /** Có khi bình luận đến từ API (dùng để nhận biết bình luận của tác giả bài viết) */
  authorId?: string
}

interface PostProps {
  id: string
  authorId?: string
  authorVerified?: boolean
  authorVerifiedUntil?: string
  author: {
    username: string
    displayName?: string
    avatar: string
  }
  image: string
  contentType?: PostResponse["contentType"]
  mediaItems?: Array<{
    id?: string
    mediaUrl: string
    thumbnailUrl?: string
    mediaType?: string
  }>
  caption: string
  tags?: string
  visibility?: ContentVisibility
  initialLikes: number
  likedByMe?: boolean
  initialComments: CommentItem[]
  commentCount?: number
  createdAt: string
  isReal?: boolean
  recommendationReason?: string
}

function mapPostResponseToCard(
  p: PostResponse,
  currentUserId?: string,
  currentUsername?: string,
  currentAvatar?: string,
  currentUserVerified?: boolean,
  currentUserVerifiedUntil?: string
): PostProps {
  const isMe = Boolean(currentUserId && p.authorId === currentUserId)
  const rawFirstMedia = p.mediaItems?.[0]?.mediaUrl || p.mediaUrl || "/profile.jpg"
  const firstMedia = resolveStorageUrl(rawFirstMedia)
  const username = isMe
    ? currentUsername || "me"
    : p.authorUsername || (p.authorId ? `user_${p.authorId.slice(0, 8)}` : "snapgram_user")
  const displayName = isMe
    ? currentUsername
    : p.authorDisplayName || p.authorUsername || username
  const avatar = resolveStorageUrl(
    isMe && currentAvatar ? currentAvatar : p.authorAvatarUrl || "/profile.jpg"
  )

  return {
    id: p.id,
    authorId: p.authorId,
    authorVerified: isMe ? Boolean(currentUserVerified) : Boolean(p.authorVerified),
    authorVerifiedUntil: isMe ? currentUserVerifiedUntil : p.authorVerifiedUntil,
    author: {
      username,
      displayName,
      avatar,
    },
    image: firstMedia,
    contentType: p.contentType,
    mediaItems:
      p.mediaItems && p.mediaItems.length > 0
        ? p.mediaItems.map((m) => ({
            ...m,
            mediaUrl: resolveStorageUrl(m.mediaUrl),
            thumbnailUrl: m.thumbnailUrl ? resolveStorageUrl(m.thumbnailUrl) : undefined,
          }))
        : [{ mediaUrl: firstMedia }],
    caption: p.caption || "",
    tags: p.tags,
    visibility: p.visibility,
    initialLikes: p.likeCount ?? 0,
    likedByMe: p.likedByMe ?? false,
    initialComments: [],
    commentCount: p.commentCount ?? 0,
    createdAt: p.createdAt || new Date().toISOString(),
    isReal: true,
    recommendationReason: p.recommendationReason,
  }
}

function PostCard({
  post,
  onPostUpdated,
  onPostDeleted,
}: {
  post: PostProps
  onPostUpdated: (id: string, updated: PostResponse) => void
  onPostDeleted: (id: string) => void
}) {
  const { user, isAuthenticated } = useAuth()
  const { openLoginModal } = useLoginModal()

  const [isLiked, setIsLiked] = useState(Boolean(post.likedByMe))
  const [likesCount, setLikesCount] = useState(post.initialLikes)
  const [isBookmarked, setIsBookmarked] = useState(false)
  const [comments, setComments] = useState<CommentItem[]>(post.initialComments)
  const [commentInput, setCommentInput] = useState("")
  const [showHeartPop, setShowHeartPop] = useState(false)
  const [refreshedCommentCount, setRefreshedCommentCount] = useState<number>()
  const firstMedia = post.mediaItems?.[0]
  const previewUrl = firstMedia?.mediaUrl || post.image
  const contentType = post.contentType?.toUpperCase()
  const isReel = (post.mediaItems?.length ?? 1) <= 1 && (
    contentType === "REEL" ||
    (contentType === "VIDEO" && previewUrl !== "/profile.jpg" && (isVideoMedia(previewUrl, firstMedia?.mediaType) || !firstMedia?.mediaType))
  )
  const postHref = isReel ? `/reel/${post.id}` : `/p/${post.id}`
  const commentsHref = isReel ? `${postHref}?comments=1` : postHref
  const reelPoster = safePoster(firstMedia?.thumbnailUrl, previewUrl)

  useEffect(() => {
    if (!isReel || !post.isReal) return
    let version = 0
    const onCommentsChanged = (event: Event) => {
      if ((event as CustomEvent<{ postId: string }>).detail?.postId !== post.id) return
      const requestVersion = ++version
      void contentService.getPost(post.id).then(updated => {
        if (version === requestVersion && typeof updated.commentCount === "number") {
          setRefreshedCommentCount(updated.commentCount)
        }
      }).catch(() => {})
    }
    window.addEventListener("snapgram:reel-comments-changed", onCommentsChanged)
    return () => {
      ++version
      window.removeEventListener("snapgram:reel-comments-changed", onCommentsChanged)
    }
  }, [isReel, post.id, post.isReal])
  const { uploading: commentUpload, upload: uploadCommentImage } = useMediaUpload()
  const isUploadingMedia = Boolean(commentUpload)

  // Modals state
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isReportOpen, setIsReportOpen] = useState(false)
  const [isCollectionOpen, setIsCollectionOpen] = useState(false)
  const [collections, setCollections] = useState<CollectionResponse[]>([])
  const [newCollectionName, setNewCollectionName] = useState("")

  const isOwner = Boolean(
    user &&
      ((post.authorId && post.authorId === user.id) ||
        post.author.username === user.username)
  )

  const handleToggleLike = async () => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }
    const nextLiked = !isLiked
    setIsLiked(nextLiked)
    setLikesCount((prev) => (nextLiked ? prev + 1 : Math.max(0, prev - 1)))

    if (post.isReal) {
      try {
        if (nextLiked) {
          await contentService.interactPost(post.id, { type: "LIKE" })
        } else {
          await contentService.unlikePost(post.id)
        }
      } catch {
        // Optimistic UI fallback
      }
    }
  }

  const handleDoubleTap = () => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }
    if (!isLiked) {
      setIsLiked(true)
      setLikesCount((prev) => prev + 1)
      if (post.isReal) {
        contentService.interactPost(post.id, { type: "LIKE" }).catch(() => {})
      }
    }
    setShowHeartPop(true)
    setTimeout(() => setShowHeartPop(false), 900)
  }

  const handleToggleBookmark = async () => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }
    const nextSaved = !isBookmarked
    setIsBookmarked(nextSaved)

    if (post.isReal) {
      try {
        if (nextSaved) {
          await contentService.savePost(post.id)
          await contentService.interactPost(post.id, { type: "SAVE" }).catch(() => {})
          toast.success("Đã lưu bài viết!")
        } else {
          await contentService.unsavePost(post.id)
          toast.success("Đã bỏ lưu bài viết.")
        }
      } catch {
        // Keep optimistic state
      }
    } else {
      toast.success(nextSaved ? "Đã lưu bài viết!" : "Đã bỏ lưu bài viết.")
    }
  }

  const handleOpenSaveToCollection = async () => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }
    setIsCollectionOpen(true)
    try {
      const list = await contentService.getMyCollections()
      setCollections(list || [])
    } catch {
      setCollections([])
    }
  }

  const handleSaveIntoCollection = async (collectionId?: string) => {
    try {
      if (post.isReal) {
        await contentService.savePost(post.id, { collectionId })
      }
      setIsBookmarked(true)
      setIsCollectionOpen(false)
      toast.success("Đã lưu bài viết vào bộ sưu tập!")
    } catch (err) {
      toast.error(getErrorMessage(err, "Không thể lưu vào bộ sưu tập."))
    }
  }

  const handleCreateCollectionAndSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newCollectionName.trim()) return
    try {
      const created = await contentService.createCollection({
        name: newCollectionName.trim(),
        private: true,
      })
      setCollections((prev) => [created, ...prev])
      setNewCollectionName("")
      await handleSaveIntoCollection(created.id)
    } catch (err) {
      toast.error(getErrorMessage(err, "Không thể tạo bộ sưu tập mới."))
    }
  }

  const handleSharePost = () => {
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${postHref}`
        : postHref

    if (post.isReal && isAuthenticated) {
      contentService.interactPost(post.id, { type: "SHARE" }).catch(() => {})
    }

    if (typeof navigator !== "undefined" && navigator.share) {
      navigator
        .share({
          title: post.author.username,
          url: shareUrl,
        })
        .catch(() => {})
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(shareUrl).catch(() => {})
      toast.success("Đã sao chép liên kết bài viết!")
    }
  }

  const submitCommentPayload = async (payload: {
    content?: string
    mediaUrl?: string
    mediaType?: CommentMediaType
  }) => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }

    const optimistic: CommentItem = {
      id: Date.now().toString(),
      username: user?.username || "me",
      text: payload.content || "",
      mediaUrl: payload.mediaUrl,
      mediaType: payload.mediaType,
      authorId: user?.id,
    }
    setComments((prev) => [...prev, optimistic])

    if (post.isReal) {
      try {
        await contentService.createComment(post.id, {
          content: payload.content || undefined,
          mediaUrl: payload.mediaUrl,
          mediaType: payload.mediaType,
        })
      } catch (err) {
        toast.error(getErrorMessage(err, "Không thể gửi bình luận."))
      }
    }
  }

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!commentInput.trim()) return
    const content = commentInput.trim()
    setCommentInput("")
    await submitCommentPayload({ content })
  }

  const handlePickCommentMedia = async (picked: PickedMedia) => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }
    if (isUploadingMedia) return

    if (picked.kind === "STICKER") {
      await submitCommentPayload({ content: picked.emoji, mediaType: "STICKER" })
      return
    }
    if (picked.kind === "GIF") {
      await submitCommentPayload({ mediaUrl: picked.url, mediaType: "GIF" })
      return
    }

    try {
      const url = await uploadCommentImage(picked.file)
      await submitCommentPayload({ mediaUrl: url, mediaType: "IMAGE" })
    } catch (err) {
      toast.error(getErrorMessage(err, "Không tải được ảnh lên."))
    }
  }

  const handleDeleteDirect = async () => {
    if (!post.isReal) {
      onPostDeleted(post.id)
      toast.success("Đã ẩn bài viết.")
      return
    }
    try {
      await contentService.deletePost(post.id)
      onPostDeleted(post.id)
      toast.success("Đã xóa bài viết.")
    } catch (err) {
      toast.error(getErrorMessage(err, "Không thể xóa bài viết."))
    }
  }

  const totalCommentsCount = isReel
    ? refreshedCommentCount ?? post.commentCount ?? 0
    : Math.max(post.commentCount ?? 0, comments.length)

  return (
    <div className="flex flex-col border-b border-border/60 pb-5 pt-3">
      {/* Header: Author info & options */}
      <div className="flex items-center justify-between py-2 px-1">
        <div className="flex items-center gap-3">
          <Link
            href={`/u/${post.author.username}`}
            className="p-[2px] rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-fuchsia-600"
          >
            <img
              src={post.author.avatar}
              alt={post.author.username}
              className="w-8 h-8 rounded-full object-cover bg-background p-0.5 select-none"
            />
          </Link>
          <div className="flex items-center gap-1.5 text-xs">
            <Link
              href={`/u/${post.author.username}`}
              className="font-semibold text-foreground tracking-tight hover:underline cursor-pointer"
            >
              {post.author.username}
            </Link>
            <VerifiedBadge
              verified={post.authorVerified}
              verifiedUntil={post.authorVerifiedUntil}
              size={13}
            />
            <span className="text-muted-foreground">•</span>
            <TimeAgo date={post.createdAt} className="text-muted-foreground" />
            {post.recommendationReason && (
              <>
                <span className="text-muted-foreground">•</span>
                <span className="text-[10px] text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded-full font-normal">
                  {post.recommendationReason}
                </span>
              </>
            )}
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground transition p-1"
              aria-label="Tùy chọn bài viết"
            >
              <BsThreeDots className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={handleOpenSaveToCollection} className="text-xs gap-2 cursor-pointer">
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Lưu vào bộ sưu tập</span>
            </DropdownMenuItem>

            {isOwner ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setIsEditOpen(true)}
                  className="text-xs gap-2 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Chỉnh sửa bài viết</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={handleDeleteDirect}
                  className="text-xs gap-2 text-destructive focus:text-destructive cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa bài viết</span>
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    if (!isAuthenticated) {
                      openLoginModal()
                      return
                    }
                    setIsReportOpen(true)
                  }}
                  className="text-xs gap-2 text-destructive focus:text-destructive cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>Báo cáo vi phạm</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {isReel ? (
        <Link
          href={postHref}
          scroll={false}
          aria-label="Mở Reel"
          className="group relative mx-auto block aspect-[9/16] w-full max-w-[min(24rem,42svh)] overflow-hidden rounded-md bg-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {previewUrl && previewUrl !== "/profile.jpg" && (
            <video
              src={previewUrl}
              poster={reelPoster}
              preload={reelPoster ? "none" : "metadata"}
              muted
              playsInline
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
          )}
          <span className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
            <span className="rounded-full bg-black/60 p-3 text-white transition group-hover:bg-black/80">
              <Play className="size-6 fill-current" />
            </span>
          </span>
        </Link>
      ) : (
        <PostMediaCarousel
          items={
            post.mediaItems && post.mediaItems.length > 0
              ? post.mediaItems
              : [{ mediaUrl: post.image }]
          }
          alt={post.caption}
          aspectRatioClassName="aspect-square"
          onDoubleTap={handleDoubleTap}
          showHeartPop={showHeartPop}
          linkHref={`/p/${post.id}`}
        />
      )}

      {/* Action Buttons: Like, Comment, Share, Bookmark */}
      <div className="flex items-center justify-between pt-3 pb-1 px-1">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={handleToggleLike}
            className="hover:opacity-75 transition active:scale-125 duration-100"
            aria-label="Thích bài viết"
          >
            <Heart
              className={`w-6 h-6 transition-colors ${
                isLiked ? "text-rose-500 fill-rose-500" : "text-foreground"
              }`}
            />
          </button>

          <Link
            href={commentsHref}
            scroll={false}
            className="hover:opacity-75 transition text-foreground"
            aria-label="Bình luận"
          >
            <MessageCircle className="w-6 h-6 -rotate-90" />
          </Link>

          <button
            type="button"
            onClick={handleSharePost}
            className="hover:opacity-75 transition text-foreground"
            aria-label="Chia sẻ"
          >
            <Send className="w-5 h-5 -rotate-12" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleToggleBookmark}
          className="hover:opacity-75 transition"
          aria-label="Lưu bài viết"
        >
          <Bookmark
            className={`w-6 h-6 transition-colors ${
              isBookmarked ? "text-foreground fill-foreground" : "text-foreground"
            }`}
          />
        </button>
      </div>

      {/* Likes Count */}
      <div className="px-1 text-xs font-semibold mt-1">
        {likesCount.toLocaleString("vi-VN")} lượt thích
      </div>

      {/* Caption */}
      <div className="px-1 text-xs mt-1 leading-relaxed">
        <Link
          href={`/u/${post.author.username}`}
          className="font-semibold mr-1.5 hover:underline"
        >
          {post.author.username}
        </Link>
        <VerifiedBadge
          verified={post.authorVerified}
          verifiedUntil={post.authorVerifiedUntil}
          size={12}
          className="mr-1.5"
        />
        <span className="text-foreground/90"><TaggedText text={post.caption} /></span>
      </div>

      {/* View Comments Link */}
      {totalCommentsCount > 0 && (
        <Link
          href={commentsHref}
          scroll={false}
          className="px-1 text-xs text-muted-foreground mt-1 hover:text-foreground transition block"
        >
          Xem tất cả {totalCommentsCount} bình luận
        </Link>
      )}

      {isReel ? (
        <Link href={commentsHref} scroll={false} className="mt-2 block border-t border-border/40 px-1 pt-2 text-xs text-muted-foreground transition hover:text-foreground">
          Thêm bình luận…
        </Link>
      ) : (
        <>
          {/* Top 2 Comments preview */}
          <div className="px-1 space-y-1 mt-1 text-xs">
            {comments.slice(-2).map((c) => {
              // Bình luận của chính tác giả bài viết -> gắn badge "Tác giả"
              const isByPostAuthor = Boolean(
                (c.authorId && post.authorId && c.authorId === post.authorId) ||
                  (c.username &&
                    post.author.username &&
                    c.username.toLowerCase() === post.author.username.toLowerCase())
              )
              return (
                <div key={c.id} className="leading-tight space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold">{c.username}</span>
                    {isByPostAuthor && <AuthorBadge />}
                    {c.mediaType === "STICKER" ? (
                      <span className="text-2xl leading-none">{c.text}</span>
                    ) : (
                      c.text && <span className="text-foreground/90"><TaggedText text={c.text} /></span>
                    )}
                  </div>
                  {c.mediaUrl && (
                    <div className="mt-0.5 rounded-lg overflow-hidden max-w-[140px] max-h-[140px] border border-border/50 bg-black/5">
                      <img
                        src={resolveStorageUrl(c.mediaUrl)}
                        alt="Bình luận ảnh"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Inline Comment Input Form */}
          {commentUpload && (
            <div className="px-1 pt-1.5">
              <UploadProgressCard upload={commentUpload} compact />
            </div>
          )}
          <form
            onSubmit={handleAddComment}
            className="flex items-center gap-2 mt-2 pt-2 border-t border-border/40 px-1"
          >
            <MediaPicker
              onPick={handlePickCommentMedia}
              disabled={isUploadingMedia}
            />
            <TagComposer
              value={commentInput}
              onValueChange={setCommentInput}
              suggestionsEnabled={isAuthenticated}
              placeholder="Thêm bình luận..."
              className="flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none border-none py-1"
            />
            {commentInput.trim() && (
              <button
                type="submit"
                className="text-xs font-semibold text-primary hover:text-primary/80 transition"
              >
                Đăng
              </button>
            )}
          </form>
        </>
      )}

      {/* Edit Post Modal */}
      <EditPostDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        postId={post.id}
        initialCaption={post.caption}
        initialTags={post.tags}
        initialVisibility={post.visibility}
        onUpdated={(updated) => onPostUpdated(post.id, updated)}
        onDeleted={(deletedId) => onPostDeleted(deletedId)}
      />

      {/* Report Post Modal */}
      <ReportDialog
        open={isReportOpen}
        onOpenChange={setIsReportOpen}
        targetType="POST"
        targetId={post.id}
        targetLabel={`@${post.author.username}`}
      />

      {/* Save to Collection Dialog */}
      <Dialog open={isCollectionOpen} onOpenChange={setIsCollectionOpen}>
        <DialogContent className="sm:max-w-[380px] rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold">
              Lưu vào bộ sưu tập
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            <div className="max-h-48 overflow-y-auto divide-y divide-border/40">
              <button
                type="button"
                onClick={() => handleSaveIntoCollection(undefined)}
                className="w-full flex items-center justify-between py-2.5 px-2 hover:bg-muted/50 rounded-lg text-xs font-medium transition"
              >
                <span>Tất cả bài viết đã lưu</span>
                <Bookmark className="w-3.5 h-3.5 text-primary" />
              </button>

              {collections.map((col) => (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => handleSaveIntoCollection(col.id)}
                  className="w-full flex items-center justify-between py-2.5 px-2 hover:bg-muted/50 rounded-lg text-xs font-medium transition"
                >
                  <span>{col.name}</span>
                  <FolderPlus className="w-3.5 h-3.5 text-muted-foreground" />
                </button>
              ))}
            </div>

            <form
              onSubmit={handleCreateCollectionAndSave}
              className="flex items-center gap-2 pt-2 border-t border-border/50"
            >
              <Input
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder="Tên bộ sưu tập mới..."
                className="h-8 text-xs"
              />
              <Button
                type="submit"
                size="sm"
                disabled={!newCollectionName.trim()}
                className="h-8 text-xs shrink-0"
              >
                Tạo & Lưu
              </Button>
            </form>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default function Pages() {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth()
  const [posts, setPosts] = useState<PostProps[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefetching, setIsRefetching] = useState(false)
  const hasLoadedRef = useRef(false)

  const loadFeed = useCallback(async (isSoft = false) => {
    if (isSoft && hasLoadedRef.current) {
      setIsRefetching(true)
    } else {
      setIsLoading(true)
    }
    try {
      let items: PostResponse[] = []

      if (isAuthenticated) {
        try {
          const feedRes = await contentService.getFeedPosts(0, 20)
          items = feedRes.content || []
        } catch {
          items = []
        }
      }

      if (items.length === 0) {
        try {
          const exploreRes = await contentService.getExplorePosts(0, 20)
          items = exploreRes.content || []
        } catch {
          items = []
        }
      }

      const mapped = items.map((p) =>
        mapPostResponseToCard(
          p,
          user?.id,
          user?.username,
          user?.avatarUrl,
          user?.verified,
          user?.verifiedUntil
        )
      )
      setPosts(mapped)
      hasLoadedRef.current = true
    } catch {
      if (!isSoft) {
        setPosts([])
      }
    } finally {
      setIsLoading(false)
      setIsRefetching(false)
    }
  }, [isAuthenticated, user?.id, user?.username, user?.avatarUrl, user?.verified, user?.verifiedUntil])

  useEffect(() => {
    if (!authLoading) {
      loadFeed()
    }
  }, [authLoading, loadFeed])

  useEffect(() => {
    const handlePostCreated = () => {
      loadFeed(true)
    }
    const handleFollowUpdated = () => {
      loadFeed(true)
    }

    window.addEventListener("snapgram:post-created", handlePostCreated)
    window.addEventListener("snapgram:follow-updated", handleFollowUpdated)

    return () => {
      window.removeEventListener("snapgram:post-created", handlePostCreated)
      window.removeEventListener("snapgram:follow-updated", handleFollowUpdated)
    }
  }, [loadFeed])

  const handlePostUpdated = (id: string, updated: PostResponse) => {
    setPosts((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              caption: updated.caption ?? item.caption,
              tags: updated.tags ?? item.tags,
              visibility: updated.visibility ?? item.visibility,
            }
          : item
      )
    )
  }

  const handlePostDeleted = (id: string) => {
    setPosts((prev) => prev.filter((item) => item.id !== id))
  }

  if (authLoading || isLoading) {
    return <FeedSkeleton count={3} />
  }

  if (posts.length === 0) {
    return (
      <div className="w-full max-w-[470px] mx-auto py-16 px-4 text-center space-y-4">
        <div className="w-16 h-16 rounded-full border-2 border-dashed border-border flex items-center justify-center mx-auto text-muted-foreground">
          <Camera className="w-8 h-8 opacity-70" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-foreground">
            Chưa có bài viết mới
          </h3>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto leading-relaxed">
            Hãy theo dõi thêm người dùng mới hoặc bấm nút tạo bài viết để chia sẻ khoảnh khắc đầu tiên của bạn!
          </p>
        </div>
        <Link
          href="/explore"
          className="inline-flex items-center gap-2 text-xs font-semibold px-4 py-2 rounded-lg bg-primary text-primary-foreground hover:opacity-90 transition"
        >
          <Compass className="w-4 h-4" />
          <span>Khám phá mọi người</span>
        </Link>
      </div>
    )
  }

  return (
    <div className="w-full max-w-[470px] mx-auto space-y-2">
      {isRefetching && (
        <div className="h-0.5 w-full bg-primary/20 overflow-hidden rounded-full my-1">
          <div className="h-full bg-primary animate-pulse w-1/3 mx-auto" />
        </div>
      )}
      {posts.map((post) => (
        <PostCard
          key={post.id}
          post={post}
          onPostUpdated={handlePostUpdated}
          onPostDeleted={handlePostDeleted}
        />
      ))}
    </div>
  )
}
