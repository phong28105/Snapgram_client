import { contentService } from "@/services/content.service"

export type FollowRelationState = "NONE" | "PENDING" | "FOLLOWING"

export interface FollowUpdatedEventDetail {
  userId: string
  viewerId?: string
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

export async function updateFollowRelation(targetId: string, current: FollowRelationState): Promise<FollowRelationState> {
  try {
    if (current === "NONE") {
      const response = await contentService.followUser(targetId)
      if (response.status === "PENDING" || response.status === "ACCEPTED") {
        return normalizeFollowStatus(response)
      }
      return normalizeFollowStatus(await contentService.getFollowStatus(targetId))
    }
    await contentService.unfollowUser(targetId)
    return "NONE"
  } catch (error) {
    const code = (error as { response?: { status?: number } })?.response?.status
    if ((current === "NONE" && code === 409) || (current !== "NONE" && code === 404)) {
      return normalizeFollowStatus(await contentService.getFollowStatus(targetId))
    }
    throw error
  }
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
