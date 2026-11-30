"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { dispatchFollowUpdated, normalizeFollowStatus, updateFollowRelation, type FollowRelationState, type FollowUpdatedEventDetail } from "@/lib/follow"
import { contentService } from "@/services/content.service"

interface Snapshot {
  key: string
  status?: FollowRelationState
  phase: "loading" | "ready" | "error"
}

export function useFollowRelation(viewerId?: string, targetId?: string) {
  const key = viewerId && targetId && viewerId !== targetId ? `${viewerId}:${targetId}` : undefined
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [busyKey, setBusyKey] = useState<string>()
  const currentKey = useRef(key)
  const revision = useRef(0)
  const inFlightRead = useRef<string | undefined>(undefined)
  const inFlightWrite = useRef(new Set<string>())

  const refresh = useCallback(async () => {
    if (!key || !targetId || inFlightRead.current === key || inFlightWrite.current.has(key)) return
    const version = ++revision.current
    inFlightRead.current = key
    setSnapshot(previous => ({ key, status: previous?.key === key ? previous.status : undefined, phase: "loading" }))
    try {
      const response = await contentService.getFollowStatus(targetId)
      if (revision.current === version) setSnapshot({ key, status: normalizeFollowStatus(response), phase: "ready" })
    } catch {
      if (revision.current === version) {
        setSnapshot(previous => ({ key, status: previous?.key === key ? previous.status : undefined, phase: "error" }))
      }
    } finally {
      if (revision.current === version) inFlightRead.current = undefined
    }
  }, [key, targetId])

  useEffect(() => {
    currentKey.current = key
    if (!key) return
    void refresh()
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<FollowUpdatedEventDetail>).detail
      if (detail?.userId !== targetId || !detail?.status) return
      if (detail.viewerId && detail.viewerId !== viewerId) return
      ++revision.current
      inFlightRead.current = undefined
      setSnapshot({ key, status: detail.status, phase: "ready" })
    }
    window.addEventListener("focus", onVisible)
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("snapgram:follow-updated", onUpdated)
    return () => {
      currentKey.current = undefined
      ++revision.current
      inFlightRead.current = undefined
      window.removeEventListener("focus", onVisible)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("snapgram:follow-updated", onUpdated)
    }
  }, [key, targetId, viewerId, refresh])

  const matching = snapshot?.key === key ? snapshot : undefined
  const status = matching?.status
  const phase = key ? matching?.phase ?? "loading" : "ready"
  const busy = Boolean(key && busyKey === key)

  const toggle = async (username?: string) => {
    if (!key || !targetId || status === undefined || phase !== "ready" || inFlightWrite.current.has(key)) return
    inFlightWrite.current.add(key)
    setBusyKey(key)
    ++revision.current
    inFlightRead.current = undefined
    try {
      const nextStatus = await updateFollowRelation(targetId, status)
      dispatchFollowUpdated({ userId: targetId, viewerId, username, status: nextStatus, prevStatus: status })
      return currentKey.current === key ? nextStatus : undefined
    } finally {
      inFlightWrite.current.delete(key)
      setBusyKey(previous => previous === key ? undefined : previous)
    }
  }

  return { status, phase, busy, refresh, toggle }
}
