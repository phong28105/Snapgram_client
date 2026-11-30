"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { siderightFooterLists } from "@/data"
import { useAuth } from "@/hooks/use-auth"
import { useLoginModal } from "@/components/providers/login-modal-provider"
import { userService } from "@/services/user.service"
import { feedService } from "@/services/feed.service"
import { resolveStorageUrl } from "@/lib/media"
import { Clock } from "lucide-react"
import { formatFollowLabel } from "@/lib/follow"
import { useFollowRelation } from "@/hooks/use-follow-relation"
import type { UserProfileResponse } from "@/types/user.type"

function SuggestedFollowButton({ suggestion }: { suggestion: UserProfileResponse }) {
  const { user, isAuthenticated, isLoading } = useAuth()
  const { openLoginModal } = useLoginModal()
  const relation = useFollowRelation(!isLoading && isAuthenticated ? user?.id : undefined, suggestion.id)
  const { status, phase, busy } = relation
  const label = formatFollowLabel(status ?? "NONE", suggestion.privateAccount ? "Yêu cầu theo dõi" : "Theo dõi")
  return (
    <button type="button"
      disabled={isLoading || phase === "loading" || busy}
      title={status === "PENDING" && phase === "ready" ? "Hủy yêu cầu theo dõi" : undefined}
      aria-label={status === "PENDING" && phase === "ready" ? "Đã gửi yêu cầu — Hủy yêu cầu theo dõi" : undefined}
      onClick={async () => {
        if (!isAuthenticated) return openLoginModal()
        if (phase === "error") return void relation.refresh()
        try {
          const next = await relation.toggle(suggestion.username)
          if (next === "NONE" && status === "PENDING") toast.success("Đã hủy yêu cầu theo dõi.")
        } catch {
          toast.error("Không thể cập nhật theo dõi.")
        }
      }}
      className={`inline-flex items-center gap-1 shrink-0 rounded-sm text-xs font-semibold transition disabled:opacity-60 ${
        status && status !== "NONE" ? "text-muted-foreground hover:text-foreground" : "text-blue-700 hover:text-blue-800 dark:text-blue-400"
      }`}
    >
      {status === "PENDING" && <Clock className="size-3" />}
      {phase === "error" ? (status ? `${label} · Thử lại` : "Thử lại") :
        (isLoading || phase === "loading") && !status ? "Đang kiểm tra…" : label}
    </button>
  )
}

const Sideright = () => {
  const { user, isAuthenticated, isLoading } = useAuth()
  const { openLoginModal } = useLoginModal()
  const [suggestions, setSuggestions] = useState<UserProfileResponse[]>([])

  useEffect(() => {
    let active = true

    const loadSuggestions = async () => {
      try {
        const blocked = isAuthenticated ? await userService.getBlockedUsers(0, 100).catch(() => null) : null
        const blockedIds = new Set(blocked?.content?.map(item => item.userId) ?? [])

        let suggestedProfiles: UserProfileResponse[] = []

        if (isAuthenticated) {
          try {
            const feedSuggestions = await feedService.getSuggestedUsers(10)
            if (feedSuggestions && feedSuggestions.length > 0) {
              const uids = feedSuggestions
                .map((s) => s.userId)
                .filter((id) => !blockedIds.has(id))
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

        const filtered = suggestedProfiles.filter(
          (item) =>
            item.id !== user?.id &&
            item.username?.toLowerCase() !== user?.username?.toLowerCase() &&
            (item.id && !blockedIds.has(item.id)) &&
            (!item.role || item.role.toUpperCase() === "USER")
        )

        setSuggestions(filtered.slice(0, 5))
      } catch {
        if (active) setSuggestions([])
      }
    }

    loadSuggestions()

    const handleBlockUpdated = (e: Event) => {
      const customEvent = e as CustomEvent<{ userId?: string; username?: string; blocked?: boolean }>
      if (customEvent.detail?.userId && customEvent.detail.blocked) {
        setSuggestions((prev) => prev.filter((item) => item.id !== customEvent.detail.userId))
      }
    }

    window.addEventListener("snapgram:block-updated", handleBlockUpdated)

    return () => {
      active = false
      window.removeEventListener("snapgram:block-updated", handleBlockUpdated)
    }
  }, [user?.id, user?.username, isAuthenticated])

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

            {suggestions.map((sug) => (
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

                  <SuggestedFollowButton suggestion={sug} />
                </div>
            ))}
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
