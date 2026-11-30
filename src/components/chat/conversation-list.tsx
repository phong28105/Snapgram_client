"use client"

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Loader2, MessageCircle, Search, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/hooks/use-auth"
import { useChat } from "@/hooks/use-chat"
import { chatService } from "@/services/chat.service"
import { contentService } from "@/services/content.service"
import { userService } from "@/services/user.service"
import { VerifiedBadge } from "@/components/ui/verified-badge"
import { resolveStorageUrl } from "@/lib/media"
import { formatRelativeTime } from "@/lib/time"
import type { ChatConversation, ChatMessage } from "@/types/chat.type"
import type { UserProfileResponse } from "@/types/user.type"

interface ConversationListProps {
  activeId?: string
  onSelect: (conversationId: string) => void
}

function getMessagePreview(message: ChatMessage | undefined, recalledIds: ReadonlySet<string>) {
  if (!message) return "Bắt đầu cuộc trò chuyện…"
  if (message.recalled || recalledIds.has(message.id)) return "Tin nhắn đã được thu hồi"
  if (message.content?.trim()) return message.content

  switch (message.type) {
    case "IMAGE":
      return "Đã gửi ảnh"
    case "GIF":
      return "Đã gửi GIF"
    case "STICKER":
      return "Đã gửi nhãn dán"
    default:
      return "Tin nhắn"
  }
}

export function ConversationList({ activeId, onSelect }: ConversationListProps) {
  const { user } = useAuth()
  const { lastEvent, refreshUnread, recalledIds, reconnectVersion } = useChat()
  const loadVersion = useRef(0)
  const handledEvent = useRef(0)

  const [conversations, setConversations] = useState<ChatConversation[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isNewChatOpen, setIsNewChatOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [following, setFollowing] = useState<UserProfileResponse[]>([])
  const [isLoadingFollowing, setIsLoadingFollowing] = useState(false)

  const loadConversations = useCallback(async () => {
    const version = ++loadVersion.current
    setIsLoading(true)
    try {
      const list = await chatService.getMyConversations()
      // Lưới an toàn: nếu backend lỡ tạo trùng hội thoại DIRECT với cùng partner thì gộp lại
      const seen = new Set<string>()
      const deduped: ChatConversation[] = []
      for (const conversation of list || []) {
        const key =
          conversation.type === "DIRECT" && conversation.partner?.id
            ? `direct:${conversation.partner.id}`
            : `id:${conversation.id}`
        if (seen.has(key)) continue
        seen.add(key)
        deduped.push(conversation)
      }
      if (version === loadVersion.current) setConversations(deduped)
    } catch {
      // Keep the current list if a refresh fails.
    } finally {
      if (version === loadVersion.current) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadConversations()
    return () => { loadVersion.current++ }
  }, [loadConversations, recalledIds, reconnectVersion])

  // Tin mới → cập nhật preview + đưa hội thoại lên đầu
  useEffect(() => {
    if (!lastEvent || lastEvent.seq <= handledEvent.current) return
    handledEvent.current = lastEvent.seq
    const { envelope } = lastEvent
    const data = envelope.data
    if (envelope.type !== "MESSAGE_CREATED" || !data?.message || !data.conversationId) return

    const incoming = data.message
    const conversationId = data.conversationId

    setConversations((prev) => {
      const index = prev.findIndex((c) => c.id === conversationId)
      if (index < 0) {
        // Hội thoại mới chưa có trong danh sách → tải lại để lấy đủ thông tin partner
        void loadConversations()
        return prev
      }
      const updated: ChatConversation = {
        ...prev[index],
        lastMessage: incoming,
        updatedAt: incoming.createdAt,
        unreadCount:
          conversationId === activeId || incoming.senderId === user?.id
            ? prev[index].unreadCount
            : prev[index].unreadCount + 1,
      }
      const rest = prev.filter((c) => c.id !== conversationId)
      return [updated, ...rest]
    })
  }, [lastEvent, activeId, user?.id, loadConversations])

  // Reset unread khi mở hội thoại
  useEffect(() => {
    if (!activeId) return
    setConversations((prev) =>
      prev.map((c) => (c.id === activeId ? { ...c, unreadCount: 0 } : c))
    )
  }, [activeId])

  // Gợi ý người để nhắn tin: chỉ những người mình ĐÃ FOLLOW và KHÔNG BỊ CHẶN.
  const loadFollowing = useCallback(async () => {
    if (!user?.id) return
    setIsLoadingFollowing(true)
    try {
      const [fRes, bRes] = await Promise.allSettled([
        contentService.getFollowing(0, 100, user.id),
        userService.getBlockedUsers(0, 100),
      ])
      const page = fRes.status === "fulfilled" ? fRes.value : { content: [] }
      const blockedIds = new Set(
        bRes.status === "fulfilled" ? (bRes.value.content || []).map((b) => b.userId) : []
      )

      const ids = (page.content || [])
        .filter((f) => !f.status || f.status === "ACCEPTED")
        .map((f) => f.followingId)
        .filter((id): id is string => Boolean(id) && id !== user.id && !blockedIds.has(id))
      if (ids.length === 0) {
        setFollowing([])
        return
      }
      const profiles = await userService.getUsersBatch(ids)
      setFollowing(
        profiles.filter(
          (u) => u.id !== user.id && !blockedIds.has(u.id) && (!u.role || u.role.toUpperCase() === "USER")
        )
      )
    } catch {
      setFollowing([])
    } finally {
      setIsLoadingFollowing(false)
    }
  }, [user?.id])

  // Mở panel "Tin nhắn mới" → nạp danh sách đã follow
  useEffect(() => {
    if (isNewChatOpen) void loadFollowing()
  }, [isNewChatOpen, loadFollowing])

  const filteredSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    // Ẩn người đã có hội thoại để gợi ý đúng người còn chưa nhắn
    const existingPartners = new Set(
      conversations
        .map((c) => c.partner?.id)
        .filter((id): id is string => Boolean(id))
    )
    return following.filter((u) => {
      if (existingPartners.has(u.id)) return false
      if (!q) return true
      return (
        u.username?.toLowerCase().includes(q) ||
        u.displayName?.toLowerCase().includes(q)
      )
    })
  }, [following, searchQuery, conversations])

  const handleStartChat = async (target: UserProfileResponse) => {
    try {
      const conversation = await chatService.getOrCreateDirectConversation({
        targetUserId: target.id,
      })
      setIsNewChatOpen(false)
      setSearchQuery("")
      await loadConversations()
      void refreshUnread()
      onSelect(conversation.id)
    } catch {
      toast.error("Không bắt đầu được hội thoại.")
    }
  }

  const totalUnread = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [conversations]
  )

  return (
    <div className="flex flex-col min-h-0 h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-border shrink-0">
        {isNewChatOpen ? (
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                setIsNewChatOpen(false)
                setSearchQuery("")
              }}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Huỷ
            </button>
            <span className="text-sm font-semibold">Tin nhắn mới</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <MessageCircle className="w-4 h-4 text-primary shrink-0" />
            <span className="text-sm font-semibold">{user?.username || "Tin nhắn"}</span>
            {totalUnread > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary text-primary-foreground font-semibold">
                {totalUnread > 99 ? "99+" : totalUnread}
              </span>
            )}
          </div>
        )}

        {!isNewChatOpen && (
          <button
            type="button"
            onClick={() => setIsNewChatOpen(true)}
            className="p-1.5 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground transition"
            title="Soạn tin nhắn mới"
          >
            <UserPlus className="w-4 h-4" />
          </button>
        )}
      </div>

      {isNewChatOpen ? (
        <div className="flex-1 flex flex-col min-h-0 p-3 space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm trong những người bạn đã theo dõi…"
              className="w-full bg-muted/60 pl-8 pr-3 py-2 rounded-lg text-xs outline-none focus:ring-1 focus:ring-primary border border-transparent focus:border-primary/40"
              autoFocus
            />
          </div>

          <div className="flex-1 overflow-y-auto space-y-1">
            {isLoadingFollowing ? (
              <div className="py-6 flex justify-center">
                <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
              </div>
            ) : filteredSuggestions.length > 0 ? (
              filteredSuggestions.map((result) => (
                <button
                  key={result.id}
                  type="button"
                  onClick={() => handleStartChat(result)}
                  className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-accent transition text-left"
                >
                  <img
                    src={resolveStorageUrl(result.avatarUrl)}
                    alt={result.username}
                    className="w-9 h-9 rounded-full object-cover border border-border"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 min-w-0">
                      <p className="text-xs font-semibold truncate">{result.username}</p>
                      <VerifiedBadge
                        verified={result.verified}
                        verifiedUntil={result.verifiedUntil}
                        size={12}
                      />
                    </div>
                    <p className="text-[10px] text-muted-foreground truncate">
                      {result.displayName || "Người dùng Snapgram"}
                    </p>
                  </div>
                </button>
              ))
            ) : searchQuery.trim() ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Không có ai trong danh sách theo dõi khớp “{searchQuery.trim()}”
              </p>
            ) : following.length === 0 ? (
              <div className="py-8 text-center space-y-1 px-4">
                <p className="text-xs font-medium">Bạn chưa theo dõi ai</p>
                <p className="text-[11px] text-muted-foreground">
                  Hãy theo dõi ai đó trước — danh sách gợi ý nhắn tin chỉ gồm
                  những người bạn đã theo dõi.
                </p>
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Bạn đã nhắn tin với tất cả người mình theo dõi.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
          {isLoading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            </div>
          ) : conversations.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center gap-2 px-6">
              <MessageCircle className="w-9 h-9 text-muted-foreground/50" />
              <p className="text-sm font-medium">Chưa có cuộc trò chuyện nào</p>
              <p className="text-[11px] text-muted-foreground">
                Bấm biểu tượng người dùng ở trên để bắt đầu.
              </p>
            </div>
          ) : (
            conversations.map((conversation) => {
              const name =
                conversation.partner?.username ||
                conversation.name ||
                "Hội thoại"
              const avatar = resolveStorageUrl(conversation.partner?.avatarUrl || conversation.avatarUrl)
              const isActive = conversation.id === activeId
              return (
                <button
                  key={conversation.id}
                  type="button"
                  onClick={() => onSelect(conversation.id)}
                  className={`w-full flex items-center gap-2.5 p-2 rounded-xl transition text-left ${
                    isActive ? "bg-accent" : "hover:bg-accent/60"
                  }`}
                >
                  <img
                    src={avatar}
                    alt={name}
                    className="w-10 h-10 rounded-full object-cover border border-border shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs font-semibold truncate">{name}</p>
                      <VerifiedBadge
                        verified={conversation.partner?.verified}
                        verifiedUntil={conversation.partner?.verifiedUntil}
                        size={12}
                      />
                      <span className="ml-auto text-[9px] text-muted-foreground shrink-0">
                        {conversation.updatedAt ? formatRelativeTime(conversation.updatedAt) : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <p
                        className={`text-[11px] truncate flex-1 ${
                          conversation.unreadCount > 0
                            ? "text-foreground font-semibold"
                            : "text-muted-foreground"
                        }`}
                      >
                        {getMessagePreview(conversation.lastMessage, recalledIds)}
                      </p>
                      {conversation.unreadCount > 0 && (
                        <span className="shrink-0 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[9px] font-bold flex items-center justify-center">
                          {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}

export default ConversationList
