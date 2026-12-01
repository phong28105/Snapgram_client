"use client"

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Loader2, RotateCcw, X } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/hooks/use-auth"
import { useChat } from "@/hooks/use-chat"
import { chatService } from "@/services/chat.service"
import { useMediaUpload } from "@/hooks/use-media-upload"
import { UploadProgressCard } from "@/components/ui/upload-progress-card"
import type { PickedMedia } from "@/components/ui/media-picker"
import { ChatComposer } from "@/components/chat/chat-composer"
import { StoryReplyPreview } from "@/components/chat/story-reply-preview"
import { VerifiedBadge } from "@/components/ui/verified-badge"
import { getErrorMessage } from "@/lib/api"
import { resolveStorageUrl } from "@/lib/media"
import { formatClock } from "@/lib/time"
import type { ChatConversation, ChatMessage } from "@/types/chat.type"

interface ChatThreadProps {
  conversationId: string
  onBack?: () => void
  /** Hiện nút quay lại cả trên desktop (dùng trong cửa sổ chat nổi). */
  backAlwaysVisible?: boolean
}

const NEAR_BOTTOM_PX = 140
const STICKER_SHORTCUTS = new Map([
  [":)", "🙂"], [":-)", "🙂"], ["<3", "❤️"], [":D", "😄"], [";)", "😉"], [":(", "🙁"],
])

/**
 * Thêm/cập nhật một tin nhắn mà không tạo bản trùng.
 *
 * Vì sao cần: khi mình gửi tin, tin được thêm optimistic (id tạm) rồi server trả về
 * bản thật, ĐỒNG THỜI WebSocket cũng broadcast chính tin đó cho mình. Nếu event WS
 * tới trước khi REST kịp trả, id thật chưa có trong danh sách → phải nhận ra bubble
 * đang "sending" cùng người gửi + nội dung để thay thế, tránh 2 bubble trùng id.
 */
function upsertMessage(list: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const byId = list.findIndex((m) => m.id === incoming.id)
  if (byId >= 0) {
    if (list[byId].recalled) return list
    const next = [...list]
    next[byId] = { ...incoming, status: "sent" }
    return next
  }

  const pendingIndex = list.findIndex(
    (m) =>
      m.status === "sending" &&
      m.senderId === incoming.senderId &&
      m.type === incoming.type &&
      (m.mediaUrl ?? null) === (incoming.mediaUrl ?? null) &&
      (m.content || null) === (incoming.content || null)
  )
  if (pendingIndex >= 0) {
    const next = [...list]
    next[pendingIndex] = { ...incoming, status: "sent" }
    return next
  }

  return [...list, { ...incoming, status: "sent" }]
}

export function ChatThread(props: ChatThreadProps) {
  return <ChatThreadSession key={props.conversationId} {...props} />
}

function ChatThreadSession({ conversationId, onBack, backAlwaysVisible = false }: ChatThreadProps) {
  const { user } = useAuth()
  const { lastEvent, typingByConversation, sendTyping, registerActiveConversation, refreshUnread, recalledIds, noteRecall, reconnectVersion } =
    useChat()

  const [conversation, setConversation] = useState<ChatConversation | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined)

  const [isSending, setIsSending] = useState(false)
  const { uploading, upload } = useMediaUpload()
  const isUploading = Boolean(uploading)
  const sendingRef = useRef(false)
  const mountedRef = useRef(false)
  const loadGeneration = useRef(0)
  const pendingRecalls = useRef(new Set<string>())

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const topSentinelRef = useRef<HTMLDivElement | null>(null)
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nearBottomRef = useRef(true)
  const isLoadingMoreRef = useRef(false)
  const hasInitialScrolledRef = useRef(false)
  const hasMoreRef = useRef(false)
  const nextCursorRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    hasMoreRef.current = hasMore
  }, [hasMore])

  useEffect(() => {
    nextCursorRef.current = nextCursor
  }, [nextCursor])

  const partner = conversation?.partner
  const partnerName = partner?.username || partner?.displayName || "Trò chuyện"
  const partnerAvatar = resolveStorageUrl(partner?.avatarUrl)

  /** Đánh dấu đang mở hội thoại này để provider không tăng badge. */
  useEffect(() => registerActiveConversation(conversationId), [conversationId, registerActiveConversation])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (typingTimerRef.current) {
        clearTimeout(typingTimerRef.current)
        sendTyping(conversationId, false)
      }
    }
  }, [conversationId, sendTyping])

  const markRead = useCallback(
    async (lastMessageId?: string) => {
      try {
        await chatService.markRead(conversationId, lastMessageId)
        void refreshUnread()
      } catch {
        // không chặn UI nếu lỗi đánh dấu đã đọc
      }
    },
    [conversationId, refreshUnread]
  )

  const loadAll = useCallback(async () => {
    const generation = ++loadGeneration.current
    setIsLoading(true)
    setIsLoadingMore(false)
    hasInitialScrolledRef.current = false
    isLoadingMoreRef.current = false
    try {
      const [conv, page] = await Promise.all([
        chatService.getConversation(conversationId),
        chatService.getMessages(conversationId, { size: 30 }),
      ])
      if (!mountedRef.current || generation !== loadGeneration.current) return
      setConversation(conv)
      setMessages((prev) => {
        const snapshot = page.content || []
        const ids = new Set(snapshot.map((m) => m.id))
        const latest = snapshot.at(-1)?.createdAt
        const newer = prev.filter((m) => !ids.has(m.id) &&
          (m.status === "sending" || m.status === "failed" || !latest || m.createdAt > latest))
        return [...snapshot, ...newer]
      })
      setHasMore(Boolean(page.hasMore))
      setNextCursor(page.nextCursor)
      void markRead()
    } catch (err) {
      if (mountedRef.current && generation === loadGeneration.current) {
        toast.error(getErrorMessage(err, "Không tải được hội thoại."))
      }
    } finally {
      if (mountedRef.current && generation === loadGeneration.current) setIsLoading(false)
    }
  }, [conversationId, markRead])

  useEffect(() => {
    void loadAll()
    return () => { loadGeneration.current++ }
  }, [loadAll, reconnectVersion])

  // Cuộn xuống cuối khi mở hội thoại và chỉ kích hoạt lazy load sau khi đã ở đáy
  useEffect(() => {
    if (!isLoading) {
      const timer = setTimeout(() => {
        bottomRef.current?.scrollIntoView({ behavior: "auto" })
        nearBottomRef.current = true
        requestAnimationFrame(() => {
          hasInitialScrolledRef.current = true
        })
      }, 60)
      return () => clearTimeout(timer)
    }
  }, [isLoading, conversationId])

  // Nhận sự kiện realtime
  useEffect(() => {
    if (!lastEvent) return
    const { envelope } = lastEvent
    const data = envelope.data
    if (!data || data.conversationId !== conversationId) return

    if (envelope.type === "MESSAGE_CREATED" && data.message) {
      const incoming = data.message
      setMessages((prev) => upsertMessage(prev, incoming))

      // Đang mở hội thoại → coi như đã đọc
      if (incoming.senderId !== user?.id) {
        void markRead(incoming.id)
      }

      if (nearBottomRef.current) {
        requestAnimationFrame(() =>
          bottomRef.current?.scrollIntoView({ behavior: "smooth" })
        )
      }
      return
    }


    if (envelope.type === "READ_RECEIPT") {
      setConversation((prev) =>
        prev ? { ...prev, lastReadMessageId: data.lastReadMessageId } : prev
      )
    }
  }, [lastEvent, conversationId, user?.id, markRead])

  const handleLoadMore = useCallback(async () => {
    const generation = loadGeneration.current
    const cursor = nextCursorRef.current
    if (!hasMoreRef.current || isLoadingMoreRef.current || !cursor) return

    isLoadingMoreRef.current = true
    setIsLoadingMore(true)

    const el = scrollRef.current
    const previousHeight = el?.scrollHeight ?? 0
    const previousTop = el?.scrollTop ?? 0

    try {
      const page = await chatService.getMessages(conversationId, {
        before: cursor,
        size: 30,
      })

      if (!mountedRef.current || generation !== loadGeneration.current) return
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id))
        const unique = (page.content || []).filter((m) => !existingIds.has(m.id))
        return [...unique, ...prev]
      })
      setHasMore(Boolean(page.hasMore))
      setNextCursor(page.nextCursor)

      // Giữ nguyên vị trí đọc sau khi chèn tin cũ lên đầu
      requestAnimationFrame(() => {
        if (!mountedRef.current || generation !== loadGeneration.current) return
        if (scrollRef.current) {
          const heightDiff = scrollRef.current.scrollHeight - previousHeight
          scrollRef.current.scrollTop = heightDiff + previousTop
        }
        isLoadingMoreRef.current = false
        setIsLoadingMore(false)
      })
    } catch {
      if (!mountedRef.current || generation !== loadGeneration.current) return
      toast.error("Không tải được tin nhắn cũ.")
      isLoadingMoreRef.current = false
      setIsLoadingMore(false)
    }
  }, [conversationId])

  // Lắng nghe IntersectionObserver ở đỉnh để tự động lazy load khi kéo lên
  useEffect(() => {
    const sentinel = topSentinelRef.current
    const container = scrollRef.current
    if (!sentinel || !container) return

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (
          entry.isIntersecting &&
          hasInitialScrolledRef.current &&
          hasMoreRef.current &&
          !isLoadingMoreRef.current
        ) {
          void handleLoadMore()
        }
      },
      {
        root: container,
        rootMargin: "140px 0px 0px 0px",
        threshold: 0,
      }
    )

    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [handleLoadMore])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    nearBottomRef.current = distance < NEAR_BOTTOM_PX

    // Dự phòng: tự động kích hoạt lazy load khi người dùng cuộn lên gần đầu (< 100px)
    if (
      hasInitialScrolledRef.current &&
      el.scrollTop < 100 &&
      hasMoreRef.current &&
      !isLoadingMoreRef.current
    ) {
      void handleLoadMore()
    }
  }

  const notifyTyping = (typing: boolean) => {
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current)
    typingTimerRef.current = null
    sendTyping(conversationId, typing)
    if (typing) {
      typingTimerRef.current = setTimeout(() => {
        typingTimerRef.current = null
        sendTyping(conversationId, false)
      }, 2_500)
    }
  }

  const sendPayload = async (payload: { content: string; type: string; mediaUrl?: string }, keepFailed: boolean) => {
    const tempId = `temp-${Date.now()}`
    const optimistic: ChatMessage = {
      id: tempId, conversationId, senderId: user?.id || "", ...payload,
      createdAt: new Date().toISOString(), status: "sending",
    }
    setMessages((prev) => [...prev, optimistic])
    notifyTyping(false)
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }))

    try {
      const saved = await chatService.sendMessage(conversationId, payload)
      if (mountedRef.current) {
        setMessages((prev) => upsertMessage(prev.filter((m) => m.id !== tempId), saved))
      }
      return true
    } catch (err) {
      if (mountedRef.current) {
        setMessages((prev) => keepFailed
          ? prev.map((m) => m.id === tempId ? { ...m, status: "failed" } : m)
          : prev.filter((m) => m.id !== tempId))
        toast.error(getErrorMessage(err, "Không gửi được tin nhắn."))
      }
      return false
    }
  }

  const withSendLock = async (action: () => Promise<boolean>): Promise<boolean> => {
    if (sendingRef.current || isUploading) return false
    sendingRef.current = true
    setIsSending(true)
    try {
      return await action()
    } catch (err) {
      if (mountedRef.current) toast.error(getErrorMessage(err, "Không tải được ảnh lên."))
      return false
    } finally {
      sendingRef.current = false
      if (mountedRef.current) setIsSending(false)
    }
  }

  const sendImage = async (file: File, content: string, keepFailed: boolean) => {
    const url = await upload(file)
    if (!mountedRef.current) return false
    return sendPayload({ content, type: "IMAGE", mediaUrl: url }, keepFailed)
  }

  const handleSendDraft = (text: string, image: File | null) => withSendLock(() => {
    if (image) return sendImage(image, text, false)
    const sticker = STICKER_SHORTCUTS.get(text.trim())
    return sendPayload(sticker
      ? { content: sticker, type: "STICKER" }
      : { content: text, type: "TEXT" }, false)
  })

  const handlePickMedia = async (picked: PickedMedia) => {
    await withSendLock(() => {
      if (picked.kind === "STICKER") return sendPayload({ content: picked.emoji, type: "STICKER" }, true)
      if (picked.kind === "GIF") return sendPayload({ content: "", type: "GIF", mediaUrl: picked.url }, true)
      return sendImage(picked.file, "", true)
    })
  }

  const handleRecall = async (message: ChatMessage) => {
    if (message.status === "failed") {
      setMessages((prev) => prev.filter((m) => m.id !== message.id))
      return
    }
    if (message.status === "sending" || message.recalled || pendingRecalls.current.has(message.id)) return
    pendingRecalls.current.add(message.id)
    try {
      await chatService.deleteMessage(conversationId, message.id)
      noteRecall(message.id)
      void refreshUnread()
    } catch (err) {
      if (mountedRef.current) toast.error(getErrorMessage(err, "Không thu hồi được tin nhắn."))
    } finally {
      pendingRecalls.current.delete(message.id)
    }
  }

  const followComposerHeight = useCallback(() => {
    if (nearBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [])

  const typingUsers = useMemo(() => {
    const list = typingByConversation[conversationId] ?? []
    return list.filter((t) => t.userId !== user?.id)
  }, [typingByConversation, conversationId, user?.id])

  const lastOwnReadIndex = useMemo(() => {
    if (!conversation?.lastReadMessageId) return -1
    return messages.findIndex((m) => m.id === conversation.lastReadMessageId)
  }, [conversation?.lastReadMessageId, messages])

  return (
    <div className="flex flex-col min-h-0 flex-1 bg-background">
      {/* Header */}
      <div className="flex items-center gap-2.5 px-3 py-2.5 border-b border-border shrink-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className={`p-1.5 -ml-1 rounded-md hover:bg-accent transition ${
              backAlwaysVisible ? "" : "md:hidden"
            }`}
            aria-label="Quay lại"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        <Link href={partner?.username ? `/u/${partner.username}` : "#"} className="shrink-0">
          <img
            src={partnerAvatar}
            alt={partnerName}
            className="w-9 h-9 rounded-full object-cover border border-border"
          />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 min-w-0">
            <p className="text-sm font-semibold truncate">{partnerName}</p>
            <VerifiedBadge
              verified={partner?.verified}
              verifiedUntil={partner?.verifiedUntil}
              size={13}
            />
          </div>
          <p className="text-[11px] text-muted-foreground truncate">
            {partner?.displayName || "Hoạt động gần đây"}
          </p>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 py-3 space-y-2 min-h-0"
      >
        {isLoading ? (
          <div className="h-full flex items-center justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-1 px-6">
            <p className="text-sm font-medium">Chưa có tin nhắn nào</p>
            <p className="text-[11px] text-muted-foreground">
              Hãy gửi lời chào đến {partnerName}.
            </p>
          </div>
        ) : (
          <>
            {/* Đầu đoạn hội thoại khi đã cuộn hết tin nhắn cũ */}
            {!hasMore && (
              <div className="flex flex-col items-center justify-center text-center py-6 px-4 space-y-2 border-b border-border/40 mb-3 select-none">
                <div className="p-[2px] rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-fuchsia-600">
                  <img
                    src={partnerAvatar}
                    alt={partnerName}
                    className="w-16 h-16 rounded-full object-cover bg-background p-0.5"
                  />
                </div>
                <div className="space-y-0.5">
                  <div className="flex items-center justify-center gap-1">
                    <span className="font-semibold text-sm">{partnerName}</span>
                    <VerifiedBadge
                      verified={partner?.verified}
                      verifiedUntil={partner?.verifiedUntil}
                      size={14}
                    />
                  </div>
                  {partner?.displayName && partner?.username && (
                    <p className="text-xs text-muted-foreground">@{partner.username}</p>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground max-w-xs">
                  Đây là phần đầu của đoạn chat với {partnerName}.
                </p>
                {partner?.username && (
                  <Link
                    href={`/u/${partner.username}`}
                    className="text-xs font-semibold px-3 py-1 rounded-lg bg-secondary hover:bg-secondary/80 text-secondary-foreground transition mt-1"
                  >
                    Xem trang cá nhân
                  </Link>
                )}
              </div>
            )}

            {/* Top sentinel để IntersectionObserver nhận biết khi chạm đỉnh */}
            <div ref={topSentinelRef} className="h-1 w-full pointer-events-none" />

            {/* Trạng thái đang lazy load tin nhắn cũ */}
            {isLoadingMore && (
              <div className="flex items-center justify-center py-2.5 text-muted-foreground gap-2 text-xs">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                <span>Đang tải tin nhắn cũ hơn…</span>
              </div>
            )}

            {messages.map((message, index) => {
              const isMe = message.senderId === user?.id
              const recalled = message.recalled || recalledIds.has(message.id)
              const isSeen = isMe && !recalled && index === lastOwnReadIndex
              const bubbleClass = `max-w-full px-3 py-1.5 rounded-2xl text-xs break-words whitespace-pre-wrap ${
                isMe
                  ? "bg-primary text-primary-foreground rounded-br-sm"
                  : "bg-muted text-foreground rounded-bl-sm"
              }`
              const failedClass = message.status === "failed" ? "opacity-60 ring-1 ring-destructive" : ""
              return (
                <div
                  key={message.id}
                  className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                >
                  <div className="group flex min-w-0 items-center gap-1.5 max-w-[80%]">
                    {isMe && !recalled && message.status !== "sending" && (
                      <button
                        type="button"
                        onClick={() => handleRecall(message)}
                        className="shrink-0 opacity-100 md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition text-muted-foreground hover:text-destructive"
                        title={message.status === "failed" ? "Bỏ tin gửi lỗi" : "Thu hồi tin nhắn"}
                      >
                        {message.status === "failed" ? <X className="w-3 h-3" /> : <RotateCcw className="w-3 h-3" />}
                      </button>
                    )}
                    {recalled ? (
                      <span className="px-3 py-1.5 rounded-2xl border border-border text-xs italic text-muted-foreground">
                        Tin nhắn đã được thu hồi
                      </span>
                    ) : message.type === "STORY_REPLY" ? (
                      <div className={`flex min-w-0 flex-col gap-1 ${isMe ? "items-end" : "items-start"}`}>
                        <StoryReplyPreview key={message.mediaUrl} mediaUrl={message.mediaUrl} isMe={isMe} />
                        {message.content && <div className={`${bubbleClass} ${failedClass}`}>{message.content}</div>}
                      </div>
                    ) : message.type === "STICKER" ? (
                      /* Sticker: emoji cỡ lớn, không có nền bubble */
                      <span
                        className={`text-5xl leading-none select-none ${
                          message.status === "failed" ? "opacity-60" : ""
                        }`}
                      >
                        {message.content}
                      </span>
                    ) : message.mediaUrl &&
                      (message.type === "IMAGE" || message.type === "GIF") ? (
                      /* Ảnh / GIF: hiển thị ảnh, kèm chú thích nếu có */
                      <div className="min-w-0 max-w-[230px] space-y-1.5">
                        <a
                          href={resolveStorageUrl(message.mediaUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="block"
                        >
                          <img
                            src={resolveStorageUrl(message.mediaUrl)}
                            alt="media"
                            loading="lazy"
                            className={`max-w-full max-h-[300px] rounded-xl object-cover border border-border ${
                              message.status === "failed"
                                ? "opacity-60 ring-1 ring-destructive"
                                : ""
                            }`}
                          />
                        </a>
                        {message.content && (
                          <div className={bubbleClass}>
                            {message.content}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className={`${bubbleClass} ${failedClass}`}>
                        {message.content}
                      </div>
                    )}
                  </div>
                  <span className="mt-1 px-1 text-[10px] leading-tight tabular-nums text-muted-foreground">
                    {message.status === "sending"
                      ? "Đang gửi…"
                      : message.status === "failed"
                        ? "Gửi lỗi"
                        : formatClock(message.createdAt)}
                    {isSeen && " · Đã xem"}
                  </span>
                </div>
              )
            })}
          </>
        )}

        {typingUsers.length > 0 && (
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground pt-1">
            <span className="flex gap-0.5">
              <span className="w-1 h-1 rounded-full bg-current animate-bounce [animation-delay:0ms]" />
              <span className="w-1 h-1 rounded-full bg-current animate-bounce [animation-delay:150ms]" />
              <span className="w-1 h-1 rounded-full bg-current animate-bounce [animation-delay:300ms]" />
            </span>
            {typingUsers[0]?.username || partnerName} đang nhập…
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      {uploading && (
        <div className="px-2.5 pt-2">
          <UploadProgressCard upload={uploading} compact />
        </div>
      )}
      <ChatComposer busy={isSending || isUploading} onSend={handleSendDraft}
        onPick={handlePickMedia} onTyping={notifyTyping} onResize={followComposerHeight} />
    </div>
  )
}

export default ChatThread
