export type FollowRelationState = "NONE" | "PENDING" | "FOLLOWING"

export interface FollowUpdatedEventDetail {
  userId: string
  username?: string
  status: FollowRelationState
  prevStatus?: FollowRelationState
  /** @deprecated legacy compatibility for listeners reading boolean */
  following?: boolean
  source?: string
}

export function normalizeFollowStatus(
  res?: { following?: boolean; status?: string | null } | null
): FollowRelationState {
  const raw = res?.status?.toUpperCase()
  if (raw === "ACCEPTED") return "FOLLOWING"
  if (raw === "PENDING") return "PENDING"
  if (raw === "SELF") return "NONE"
  return res?.following ? "FOLLOWING" : "NONE"
}

export function formatFollowLabel(
  status: FollowRelationState,
  noneLabel = "Theo dõi"
): string {
  if (status === "FOLLOWING") return "Đang theo dõi"
  if (status === "PENDING") return "Đã gửi yêu cầu"
  return noneLabel
}

export function dispatchFollowUpdated(detail: FollowUpdatedEventDetail): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(
    new CustomEvent<FollowUpdatedEventDetail>("snapgram:follow-updated", {
      detail: {
        ...detail,
        following: detail.status === "FOLLOWING",
      },
    })
  )
}
