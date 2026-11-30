"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { siderightFooterLists } from "@/data"
import { useAuth } from "@/hooks/use-auth"
import { useLoginModal } from "@/components/providers/login-modal-provider"
import { userService } from "@/services/user.service"
import { feedService } from "@/services/feed.service"
import { contentService } from "@/services/content.service"
import { resolveStorageUrl } from "@/lib/media"
import {
  dispatchFollowUpdated,
  formatFollowLabel,
  normalizeFollowStatus,
  type FollowRelationState,
  type FollowUpdatedEventDetail,
} from "@/lib/follow"
import type { UserProfileResponse } from "@/types/user.type"

const Sideright = () => {
  const { user, isAuthenticated, isLoading } = useAuth()
  const { openLoginModal } = useLoginModal()

  const [suggestions, setSuggestions] = useState<UserProfileResponse[]>([])
  const [followedMap, setFollowedMap] = useState<Record<string, FollowRelationState>>({})

  useEffect(() => {
    let active = true

    const loadSuggestions = async () => {
      try {
        let followedIds = new Set<string>()
        let blockedIds = new Set<string>()

        if (isAuthenticated) {
          const [fRes, bRes] = await Promise.allSettled([
            contentService.getFollowing(0, 100),
            userService.getBlockedUsers(0, 100),
          ])
          if (fRes.status === "fulfilled") {
            followedIds = new Set((fRes.value.content || []).map((f) => f.followingId))
          }
          if (bRes.status === "fulfilled") {
            blockedIds = new Set((bRes.value.content || []).map((b) => b.userId))
          }
        }

        let suggestedProfiles: UserProfileResponse[] = []

        if (isAuthenticated) {
          try {
            const feedSuggestions = await feedService.getSuggestedUsers(10)
            if (feedSuggestions && feedSuggestions.length > 0) {
              const uids = feedSuggestions
                .map((s) => s.userId)
                .filter((id) => !followedIds.has(id) && !blockedIds.has(id))
              if (uids.length > 0) {
                suggestedProfiles = await userService.getUsersBatch(uids)
              }
            }
          } catch {
            // Fallback to search
          }
        }

        if (suggestedProfiles.length === 0) {
          const searchRes = await userService.searchUsers("", 0, 15)
          suggestedProfiles = searchRes.content || []
        }

        if (!active) return

        // Loại bỏ chính mình, người ĐÃ theo dõi, người ĐÃ chặn, và tài khoản không phải USER khỏi danh sách gợi ý
        const filtered = suggestedProfiles.filter(
          (item) =>
            item.id !== user?.id &&
            item.username?.toLowerCase() !== user?.username?.toLowerCase() &&
            (!item.id || (!followedIds.has(item.id) && !blockedIds.has(item.id))) &&
            (!item.role || item.role.toUpperCase() === "USER")
        )

        const list = filtered.slice(0, 5)
        setSuggestions(list)

        const nextMap: Record<string, FollowRelationState> = {}
        const realIds = list
          .map((s) => s.id)
          .filter((id): id is string => Boolean(id && !id.startsWith("s")))

        if (isAuthenticated && realIds.length > 0) {
          try {
            const statuses = await contentService.getFollowStatuses(realIds)
            if (!active) return
            list.forEach((s) => {
              if (s.id && statuses[s.id]) {
                nextMap[s.username] = normalizeFollowStatus(statuses[s.id])
              }
            })
          } catch {
            // Fallback to individual checks or empty map
          }
        }
        setFollowedMap((prev) => ({ ...prev, ...nextMap }))
      } catch {
        if (active) setSuggestions([])
      }
    }

    loadSuggestions()

    const handleFollowUpdated = (e: Event) => {
      const detail = (e as CustomEvent<FollowUpdatedEventDetail>).detail
      if (!detail?.username) return
      const nextStatus: FollowRelationState =
        detail.status ?? (detail.following ? "FOLLOWING" : "NONE")
      setFollowedMap((prev) => ({
        ...prev,
        [detail.username!]: nextStatus,
      }))
    }

    const handleBlockUpdated = (e: Event) => {
      const customEvent = e as CustomEvent<{ userId?: string; username?: string; blocked?: boolean }>
      if (customEvent.detail?.userId && customEvent.detail.blocked) {
        setSuggestions((prev) => prev.filter((item) => item.id !== customEvent.detail.userId))
      }
    }

    window.addEventListener("snapgram:follow-updated", handleFollowUpdated)
    window.addEventListener("snapgram:block-updated", handleBlockUpdated)

    return () => {
      active = false
      window.removeEventListener("snapgram:follow-updated", handleFollowUpdated)
      window.removeEventListener("snapgram:block-updated", handleBlockUpdated)
    }
  }, [user?.id, user?.username, isAuthenticated])

  const handleToggleFollow = async (sug: UserProfileResponse) => {
    if (!isAuthenticated) {
      openLoginModal()
      return
    }

    if (
      (sug.id && user?.id && sug.id === user.id) ||
      (sug.username && user?.username && sug.username.toLowerCase() === user.username.toLowerCase())
    ) {
      toast.error("Bạn không thể tự theo dõi chính mình.")
      return
    }

    const prevStatus: FollowRelationState = followedMap[sug.username] ?? "NONE"
    const isRealUuid = sug.id && !sug.id.startsWith("s")

    if (isRealUuid) {
      const optimisticNext: FollowRelationState =
        prevStatus === "NONE" ? (sug.privateAccount ? "PENDING" : "FOLLOWING") : "NONE"
      setFollowedMap((prev) => ({ ...prev, [sug.username]: optimisticNext }))
      try {
        if (prevStatus === "NONE") {
          const res = await contentService.followUser(sug.id)
          const actualStatus: FollowRelationState =
            res.status === "PENDING" ? "PENDING" : "FOLLOWING"
          setFollowedMap((prev) => ({ ...prev, [sug.username]: actualStatus }))
          if (actualStatus === "PENDING") {
            toast.info(`Đã gửi yêu cầu theo dõi @${sug.username}`)
          } else {
            toast.success(`Đã theo dõi @${sug.username}`)
          }
          dispatchFollowUpdated({
            userId: sug.id,
            username: sug.username,
            status: actualStatus,
            prevStatus,
            source: "sideright",
          })
        } else {
          await contentService.unfollowUser(sug.id)
          setFollowedMap((prev) => ({ ...prev, [sug.username]: "NONE" }))
          if (prevStatus === "PENDING") {
            toast.info(`Đã hủy yêu cầu theo dõi @${sug.username}`)
          } else {
            toast.success(`Đã hủy theo dõi @${sug.username}`)
          }
          dispatchFollowUpdated({
            userId: sug.id,
            username: sug.username,
            status: "NONE",
            prevStatus,
            source: "sideright",
          })
        }
      } catch (err: any) {
        const status = err?.response?.status
        const msg = err?.response?.data?.message || err?.message || ""
        if (prevStatus === "NONE" && (status === 409 || msg.includes("Already following"))) {
          try {
            const actual = await contentService.getFollowStatus(sug.id)
            const synced = normalizeFollowStatus(actual)
            setFollowedMap((prev) => ({ ...prev, [sug.username]: synced }))
            if (synced === "PENDING") {
              toast.info(`Bạn đã gửi yêu cầu theo dõi @${sug.username}`)
            } else if (synced === "FOLLOWING") {
              toast.success(`Đang theo dõi @${sug.username}`)
            }
            dispatchFollowUpdated({
              userId: sug.id,
              username: sug.username,
              status: synced,
              prevStatus,
              source: "sideright",
            })
          } catch {
            setFollowedMap((prev) => ({ ...prev, [sug.username]: prevStatus }))
            toast.error("Không thể cập nhật theo dõi.")
          }
        } else {
          setFollowedMap((prev) => ({ ...prev, [sug.username]: prevStatus }))
          toast.error("Không thể cập nhật theo dõi.")
        }
      }
    } else {
      const nextStatus: FollowRelationState = prevStatus === "NONE" ? "FOLLOWING" : "NONE"
      setFollowedMap((prev) => ({ ...prev, [sug.username]: nextStatus }))
      if (nextStatus === "FOLLOWING") {
        toast.success(`Đã theo dõi @${sug.username}`)
      } else {
        toast.success(`Đã hủy theo dõi @${sug.username}`)
      }
    }
  }

  return (
    <aside className="max-[1160px]:hidden ps-16 pt-8 w-[319px]">
      <div className="flex flex-col space-y-6">
        {/* Current user account or login prompt */}
        {isAuthenticated && user ? (
          <div className="flex flex-row items-center justify-between w-full">
            <Link
              href="/profile"
              className="flex flex-row items-center gap-x-3 hover:opacity-80 transition min-w-0"
            >
              <img
                src={resolveStorageUrl(user.avatarUrl)}
                alt={user.username || "profile"}
                className="w-[44px] h-[44px] object-cover rounded-full border border-border shrink-0"
              />
              <div className="flex flex-col min-w-0">
                <h6 className="text-xs font-bold tracking-tight truncate">{user.username}</h6>
                <span className="text-[11px] text-muted-foreground truncate max-w-[140px]">
                  {user.displayName || user.email}
                </span>
              </div>
            </Link>

            <button
              type="button"
              onClick={openLoginModal}
              className="font-semibold text-blue-500 text-xs hover:opacity-80 transition duration-75 shrink-0"
            >
              Chuyển
            </button>
          </div>
        ) : !isLoading ? (
          <div className="flex flex-row items-center justify-between w-full p-3 rounded-xl border border-border bg-card/60">
            <div className="flex flex-col">
              <h6 className="text-xs font-bold">Đăng nhập Snapgram</h6>
              <span className="text-[11px] text-muted-foreground">
                Để xem thêm bài viết & tương tác
              </span>
            </div>
            <button
              type="button"
              onClick={openLoginModal}
              className="font-semibold text-xs text-primary hover:underline transition"
            >
              Đăng nhập
            </button>
          </div>
        ) : null}

        {/* Suggested for you */}
        {suggestions.length > 0 && (
          <div className="flex flex-col space-y-4">
            <div className="flex flex-row justify-between items-center">
              <h5 className="text-xs text-muted-foreground font-semibold">
                Gợi ý cho bạn
              </h5>
              <Link
                href="/explore"
                className="text-xs text-foreground font-semibold tracking-tight hover:text-muted-foreground duration-75 transition"
              >
                Xem tất cả
              </Link>
            </div>

            {suggestions.map((sug) => {
              const relStatus: FollowRelationState = followedMap[sug.username] ?? "NONE"
              const hasRelation = relStatus !== "NONE"
              return (
                <div
                  key={sug.id || sug.username}
                  className="flex flex-row justify-between items-center gap-2"
                >
                  <Link
                    href={`/u/${sug.username}`}
                    className="flex flex-row items-center gap-x-3 min-w-0 hover:opacity-85 transition"
                  >
                    <img
                      src={resolveStorageUrl(sug.avatarUrl)}
                      alt={sug.username}
                      className="w-[38px] h-[38px] object-cover rounded-full border border-border shrink-0"
                    />
                    <div className="min-w-0">
                      <h6 className="text-xs font-semibold tracking-tight truncate">
                        {sug.username}
                      </h6>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {sug.displayName || "Gợi ý cho bạn"}
                      </p>
                    </div>
                  </Link>

                  <button
                    type="button"
                    onClick={() => handleToggleFollow(sug)}
                    className={`font-semibold text-xs transition duration-75 shrink-0 ${
                      hasRelation
                        ? "text-muted-foreground hover:text-foreground"
                        : "text-blue-500 hover:opacity-80"
                    }`}
                  >
                    {formatFollowLabel(relStatus)}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      <footer className="mt-10">
        <div className="flex flex-col space-y-4">
          <ul className="flex flex-row flex-wrap gap-x-1">
            {siderightFooterLists.map((list, listIndex) => (
              <li
                key={list}
                className="cursor-pointer hover:underline text-muted-foreground text-xs"
              >
                {list}
                {listIndex !== siderightFooterLists.length - 1 ? " ·" : ""}
              </li>
            ))}
          </ul>

          <h6 className="text-muted-foreground text-xs uppercase">
            &copy; 2026 Snapgram
          </h6>
        </div>
      </footer>
    </aside>
  )
}

export default Sideright
