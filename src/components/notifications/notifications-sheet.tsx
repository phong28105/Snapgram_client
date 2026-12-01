"use client"

import React, { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { Button } from "@/components/ui/button"
import { Check, Heart, MessageCircle, UserPlus, Bell, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/hooks/use-auth"
import { useNotifications } from "@/hooks/use-notifications"
import { useLoginModal } from "@/components/providers/login-modal-provider"
import { contentService } from "@/services/content.service"
import { notificationService } from "@/services/notification.service"
import { userService } from "@/services/user.service"
import { getErrorMessage } from "@/lib/api"
import { resolveStorageUrl } from "@/lib/media"
import {
  dispatchFollowUpdated,
  formatFollowLabel,
  normalizeFollowStatus,
  updateFollowRelation,
  type FollowRelationState,
  type FollowUpdatedEventDetail,
} from "@/lib/follow"
import { TimeAgo } from "@/components/ui/time-ago"
import type { FollowResponse } from "@/types/content.type"
import type { NotificationResponse } from "@/types/notification.type"
import type { UserProfileResponse } from "@/types/user.type"

interface NotificationsSheetProps {
  children: React.ReactNode
}

function getPendingActorId(item: NotificationResponse): string | undefined {
  return item.targetType === "FOLLOW_REQUEST" ? item.actorId ?? item.targetId : undefined
}

function parseNotificationMessage(item: NotificationResponse): string {
  if (item.payload) {
    if (typeof item.payload === "string") {
      try {
        const parsed = JSON.parse(item.payload)
        if (parsed.message) return parsed.message
      } catch {
        return item.payload
      }
    } else if (typeof item.payload === "object" && (item.payload as any).message) {
      return (item.payload as any).message
    }
  }

  switch (item.type) {
    case "LIKE":
      return "đã thích bài viết của bạn."
    case "COMMENT":
      return "đã bình luận về bài viết của bạn."
    case "REPLY":
      return "đã trả lời bình luận của bạn."
    case "FOLLOW":
      return item.targetType === "FOLLOW_REQUEST"
        ? "đã gửi yêu cầu theo dõi bạn."
        : "đã bắt đầu theo dõi bạn."
    case "MENTION":
      return "đã nhắc đến bạn trong một bài viết."
    case "MESSAGE":
      return "đã gửi cho bạn một tin nhắn."
    case "REPORT_RESOLVED":
      return "báo cáo của bạn đã được giải quyết."
    default:
      return "có hoạt động mới liên quan đến bạn."
  }
}

export function NotificationsSheet({ children }: NotificationsSheetProps) {
  const { user, isAuthenticated } = useAuth()
  const userId = isAuthenticated ? user?.id : undefined

  return (
    <NotificationsSheetForAccount key={userId} userId={userId}>
      {children}
    </NotificationsSheetForAccount>
  )
}

function NotificationsSheetForAccount({ children, userId }: NotificationsSheetProps & { userId?: string }) {
  const { openLoginModal } = useLoginModal()
  const { refreshUnreadCount } = useNotifications()
  const mounted = useRef(false)
  const loadVersion = useRef(0)
  const reading = useRef(false)
  const busyActions = useRef(new Set<string>())
  const followVersions = useRef(new Map<string, number>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(busyActions.current)
  const [markingRead, setMarkingRead] = useState(false)
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationResponse[]>([])
  const [userProfileMap, setUserProfileMap] = useState<Record<string, UserProfileResponse>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [pendingRequests, setPendingRequests] = useState<FollowResponse[] | null>(null)
  const [requestsFailed, setRequestsFailed] = useState(false)
  const [notificationsFailed, setNotificationsFailed] = useState(false)
  const [followedMap, setFollowedMap] = useState<Partial<Record<string, FollowRelationState>>>({})

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      loadVersion.current++
    }
  }, [])

  const loadNotificationsData = useCallback(async () => {
    if (!userId || !mounted.current) return
    const version = ++loadVersion.current
    setIsLoading(true)

    const [notifResult, requestResult] = await Promise.allSettled([
      notificationService.getNotifications(false, 0, 30),
      contentService.getPendingFollowRequests(0, 20),
    ])
    if (version !== loadVersion.current) return

    const notifs = notifResult.status === "fulfilled"
      ? (notifResult.value.content ?? []).map((item) => ({ ...item, isRead: item.isRead ?? item.read ?? false }))
      : []
    const pending = requestResult.status === "fulfilled" ? requestResult.value.content ?? [] : null

    setNotifications(notifs)
    setPendingRequests(pending)
    setRequestsFailed(requestResult.status === "rejected")
    setNotificationsFailed(notifResult.status === "rejected")
    setIsLoading(false)

    const userIds = new Set((pending ?? []).map((request) => request.followerId))
    for (const item of notifs) {
      const actorId = item.actorId ?? getPendingActorId(item)
      if (actorId) userIds.add(actorId)
    }
    if (userIds.size > 0) {
      void userService.getUsersBatch(Array.from(userIds)).then((profiles) => {
        if (version !== loadVersion.current) return
        setUserProfileMap(Object.fromEntries(profiles.map((profile) => [profile.id, profile])))
      }).catch(() => {
        // Use actor details from the notification when profile enrichment is unavailable.
      })
    }

    const followActorIds = new Set<string>()
    for (const item of notifs) {
      if (item.type === "FOLLOW" && item.targetType !== "FOLLOW_REQUEST" && item.actorId && item.actorId !== userId) {
        followActorIds.add(item.actorId)
      }
    }
    if (!followActorIds.size) return

    const actorIds = Array.from(followActorIds)
    // A lookup started during or before a local mutation cannot overwrite that mutation.
    const lookupVersions = new Map(
      actorIds.filter((id) => !busyActions.current.has(`follow:${id}`))
        .map((id) => [id, followVersions.current.get(id)] as const)
    )
    void contentService.getFollowStatuses(actorIds).catch(() => null).then((statuses) => {
      if (version !== loadVersion.current) return
      const currentIds = actorIds.filter((id) =>
        lookupVersions.has(id) && lookupVersions.get(id) === followVersions.current.get(id)
      )
      setFollowedMap((previous) => {
        const next = { ...previous }
        for (const id of currentIds) {
          if (statuses?.[id]) next[id] = normalizeFollowStatus(statuses[id])
          else delete next[id]
        }
        return next
      })
    })
  }, [userId])

  useEffect(() => {
    if (!open || !userId) return
    const refresh = () => void loadNotificationsData()
    const syncFollow = (event: Event) => {
      const detail = (event as CustomEvent<FollowUpdatedEventDetail>).detail
      if (!detail?.userId || (detail.viewerId && detail.viewerId !== userId)) return
      if (busyActions.current.has(`follow:${detail.userId}`)) return
      followVersions.current.set(detail.userId, (followVersions.current.get(detail.userId) ?? 0) + 1)
      setFollowedMap((prev) => ({ ...prev, [detail.userId]: detail.status }))
    }
    refresh()
    window.addEventListener("snapgram:notification-received", refresh)
    window.addEventListener("snapgram:follow-updated", syncFollow)
    return () => {
      loadVersion.current++
      window.removeEventListener("snapgram:notification-received", refresh)
      window.removeEventListener("snapgram:follow-updated", syncFollow)
    }
  }, [open, userId, loadNotificationsData])

  const startAction = (key: string) => {
    if (busyActions.current.has(key)) return false
    busyActions.current.add(key)
    setBusy(new Set(busyActions.current))
    return true
  }

  const endAction = (key: string) => {
    busyActions.current.delete(key)
    if (mounted.current) setBusy(new Set(busyActions.current))
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen && !userId) {
      openLoginModal()
      return
    }
    if (nextOpen) setIsLoading(true)
    setOpen(nextOpen)
  }

  const markRead = async (item?: NotificationResponse) => {
    if (item?.isRead || reading.current) return
    reading.current = true
    setMarkingRead(true)
    try {
      if (item) await notificationService.markAsRead(item.id)
      else await notificationService.markAllAsRead()
      if (!mounted.current) return
      setNotifications((prev) => prev.map((n) => !item || n.id === item.id ? { ...n, isRead: true } : n))
      if (!item) toast.success("Đã đánh dấu tất cả là đã đọc.")
    } catch (err) {
      if (mounted.current) toast.error(getErrorMessage(err, "Không thể đánh dấu đã đọc."))
    } finally {
      reading.current = false
      if (mounted.current) {
        // Read from the server again: a notification may have arrived during the write.
        void refreshUnreadCount()
        void loadNotificationsData()
        setMarkingRead(false)
      }
    }
  }

  const handleNotificationClick = (item: NotificationResponse) => {
    void markRead(item)
    setOpen(false)
  }

  const handleRequest = async (followId: string, action: "accept" | "reject") => {
    const key = `request:${followId}`
    if (isLoading || !startAction(key)) return
    const accepting = action === "accept"
    try {
      if (accepting) await contentService.acceptFollowRequest(followId)
      else await contentService.rejectFollowRequest(followId)
      if (!mounted.current) return
      setPendingRequests((prev) => prev?.filter((request) => request.id !== followId) ?? null)
      toast.success(accepting ? "Đã chấp nhận yêu cầu theo dõi!" : "Đã từ chối yêu cầu theo dõi.")
    } catch (err) {
      if (mounted.current) {
        toast.error(getErrorMessage(err, accepting ? "Không thể chấp nhận yêu cầu." : "Không thể từ chối yêu cầu."))
      }
    } finally {
      try {
        if (mounted.current) {
          void refreshUnreadCount()
          await loadNotificationsData()
        }
      } finally {
        endAction(key)
      }
    }
  }

  const handleFollowBack = async (actorId: string, username: string, prevStatus: FollowRelationState) => {
    const key = `follow:${actorId}`
    if (isLoading || !startAction(key)) return
    followVersions.current.set(actorId, (followVersions.current.get(actorId) ?? 0) + 1)
    try {
      const status = await updateFollowRelation(actorId, prevStatus)
      if (!mounted.current) return
      setFollowedMap((prev) => ({ ...prev, [actorId]: status }))
      if (status === prevStatus) return
      dispatchFollowUpdated({ userId: actorId, viewerId: userId, username, status, prevStatus, source: "notifications" })
      if (status === "PENDING") toast.info(`Đã gửi yêu cầu theo dõi @${username}`)
      else if (status === "FOLLOWING") toast.success(`Đã theo dõi @${username}`)
      else if (prevStatus === "PENDING") toast.info(`Đã hủy yêu cầu theo dõi @${username}`)
      else toast.success(`Đã hủy theo dõi @${username}`)
    } catch (err) {
      if (mounted.current) {
        toast.error(getErrorMessage(err, "Thao tác thất bại."))
        void loadNotificationsData()
      }
    } finally {
      endAction(key)
    }
  }

  const pendingActorIds = new Set(pendingRequests?.map((request) => request.followerId))
  const pendingNotices = new Map<string, NotificationResponse>()
  const activityNotifications = notifications.filter((item) => {
    const actorId = getPendingActorId(item)
    if (!actorId || !pendingActorIds.has(actorId)) return true
    if (!pendingNotices.has(actorId)) pendingNotices.set(actorId, item)
    return false
  })

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent
        side="left"
        className="w-full sm:max-w-[390px] p-0 bg-white dark:bg-zinc-900 border-r border-border flex flex-col"
      >
        <SheetHeader className="px-5 py-4 border-b border-border/60 flex flex-row items-center justify-between space-y-0">
          <SheetTitle className="text-base font-bold">Thông báo</SheetTitle>
          <button
            type="button"
            disabled={markingRead}
            onClick={() => void markRead()}
            className="text-xs font-semibold text-primary hover:underline mr-6 cursor-pointer"
          >
            Đánh dấu đã đọc
          </button>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto divide-y divide-border/40">
          {pendingRequests && pendingRequests.length > 0 && (
            <section className="space-y-2 bg-muted/30 px-4 py-3">
              <h2 className="text-xs font-bold text-foreground">
                Yêu cầu theo dõi ({pendingRequests.length})
              </h2>
              <ul className="divide-y divide-border/60">
                {pendingRequests.map((request) => {
                  const profile = userProfileMap[request.followerId]
                  const notice = pendingNotices.get(request.followerId)
                  const username = profile?.username || notice?.actorUsername
                  const name = username ? `@${username}`
                    : profile?.displayName || notice?.actorDisplayName || "Người dùng Snapgram"
                  const avatar = resolveStorageUrl(profile?.avatarUrl || notice?.actorAvatarUrl)
                  const disabled = isLoading || busy.has(`request:${request.id}`)
                  const details = (
                    <>
                      <img
                        src={avatar}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded-full border border-border object-cover"
                      />
                      <span className="min-w-0 text-xs [overflow-wrap:anywhere]">
                        <span className="block font-semibold">{name}</span>
                        <span className="block text-muted-foreground">muốn theo dõi bạn</span>
                        <TimeAgo
                          date={request.createdAt ?? notice?.createdAt}
                          className="block text-[11px] text-muted-foreground"
                        />
                      </span>
                    </>
                  )

                  return (
                    <li key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                      {username ? (
                        <Link
                          href={`/u/${username}`}
                          onClick={() => setOpen(false)}
                          className="flex min-w-[8.5rem] flex-1 items-center gap-2.5 hover:underline"
                        >
                          {details}
                        </Link>
                      ) : (
                        <div className="flex min-w-[8.5rem] flex-1 items-center gap-2.5">{details}</div>
                      )}
                      <div className="ml-auto flex flex-wrap gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={disabled}
                          onClick={() => void handleRequest(request.id, "accept")}
                          className="h-8 px-2.5 text-xs"
                        >
                          Chấp nhận
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={disabled}
                          onClick={() => void handleRequest(request.id, "reject")}
                          className="h-8 px-2.5 text-xs"
                        >
                          Từ chối
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {!isLoading && (requestsFailed || notificationsFailed) && (
            <div className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="text-xs text-muted-foreground" role="status">
                {requestsFailed && <p>Không thể tải yêu cầu theo dõi.</p>}
                {notificationsFailed && <p>Không thể tải thông báo.</p>}
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => void loadNotificationsData()}>
                Thử lại
              </Button>
            </div>
          )}

          {isLoading && activityNotifications.length === 0 && !pendingRequests?.length && (
            <div className="flex flex-col items-center justify-center p-8 text-muted-foreground gap-2" role="status">
              <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
              <span className="text-xs">Đang tải thông báo...</span>
            </div>
          )}

          {!isLoading && !requestsFailed && !notificationsFailed && activityNotifications.length === 0 && pendingRequests?.length === 0 && (
            <div className="flex flex-col items-center justify-center p-12 text-center text-muted-foreground gap-3">
              <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center">
                <Bell className="w-6 h-6 text-muted-foreground/60" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Chưa có thông báo nào</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Khi có lượt thích, bình luận hoặc người theo dõi mới, bạn sẽ thấy ở đây.
                </p>
              </div>
            </div>
          )}

          {activityNotifications.map((item) => {
            const actorId = item.actorId ?? getPendingActorId(item)
            const actorProfile = actorId ? userProfileMap[actorId] : null
            const username = actorProfile?.username || item.actorUsername || actorId || "Snapgram"
            const avatar = resolveStorageUrl(actorProfile?.avatarUrl || item.actorAvatarUrl)
            const message = parseNotificationMessage(item)
            const followStatus = item.type === "FOLLOW" && item.targetType !== "FOLLOW_REQUEST" && actorId && actorId !== userId
              ? followedMap[actorId]
              : undefined
            const targetPostId =
              item.targetType === "POST" || item.targetType === "COMMENT"
                ? item.targetId
                : undefined

            return (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-muted/50 transition ${
                  !item.isRead ? "bg-primary/5" : ""
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Link
                    href={`/u/${username}`}
                    onClick={() => handleNotificationClick(item)}
                    className="relative shrink-0"
                  >
                    <img
                      src={avatar}
                      alt={username}
                      className="w-10 h-10 rounded-full object-cover border border-border"
                    />
                    <span className="absolute -bottom-1 -right-1 p-1 rounded-full bg-background border border-border">
                      {item.type === "LIKE" && (
                        <Heart className="w-2.5 h-2.5 text-rose-500 fill-rose-500" />
                      )}
                      {item.type === "COMMENT" && (
                        <MessageCircle className="w-2.5 h-2.5 text-primary fill-primary" />
                      )}
                      {item.type === "REPLY" && (
                        <MessageCircle className="w-2.5 h-2.5 text-sky-500 fill-sky-500" />
                      )}
                      {item.type === "FOLLOW" && (
                        <UserPlus className="w-2.5 h-2.5 text-emerald-500" />
                      )}
                      {item.type !== "LIKE" && item.type !== "COMMENT" && item.type !== "REPLY" && item.type !== "FOLLOW" && (
                        <Bell className="w-2.5 h-2.5 text-amber-500" />
                      )}
                    </span>
                  </Link>

                  <div className="text-xs leading-snug min-w-0 flex-1">
                    <Link
                      href={`/u/${username}`}
                      onClick={() => handleNotificationClick(item)}
                      className="font-semibold hover:underline mr-1"
                    >
                      @{username}
                    </Link>
                    <span className="text-foreground/90">{message}</span>
                    <span className="text-muted-foreground ml-1.5 text-[11px] block mt-0.5">
                      <TimeAgo date={item.createdAt} />
                    </span>
                  </div>
                </div>

                {actorId && followStatus !== undefined ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={followStatus === "NONE" ? "default" : "secondary"}
                    disabled={isLoading || busy.has(`follow:${actorId}`)}
                    onClick={() => void handleFollowBack(actorId, username, followStatus)}
                    className="h-7 text-xs px-2.5 shrink-0"
                  >
                    {formatFollowLabel(followStatus, "Theo dõi lại")}
                  </Button>
                ) : targetPostId ? (
                  <Link
                    href={`/p/${targetPostId}`}
                    onClick={() => handleNotificationClick(item)}
                    className="text-xs font-medium text-primary hover:underline shrink-0 px-2 py-1 bg-muted/60 rounded"
                  >
                    Xem bài viết
                  </Link>
                ) : null}
                {!item.isRead && (
                  <button type="button" disabled={markingRead} onClick={() => void markRead(item)}
                    className="shrink-0 rounded p-1.5 hover:bg-muted disabled:opacity-50"
                    aria-label="Đánh dấu thông báo này là đã đọc" title="Đánh dấu đã đọc">
                    <Check className="h-4 w-4" />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </SheetContent>
    </Sheet>
  )
}
