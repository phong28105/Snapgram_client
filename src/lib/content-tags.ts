export type TagMarker = "@" | "#"

export interface TagToken {
  marker: TagMarker
  value: string
  start: number
  end: number
}

export const DEFAULT_HASHTAGS = ["xuhuong", "dalat", "saigon", "vietnam"] as const

const MENTION_CHAR = /^[A-Za-z0-9._]$/
const HASHTAG_CHAR = /^[A-Za-z0-9_]$/
// Keep mention boundaries and lengths aligned with the content service.
const BEFORE_MENTION = /[\p{L}\p{N}_.+@-]$/u
const AFTER_MENTION = /^[\p{L}\p{N}_.@]/u

function isMarker(value: string): value is TagMarker {
  return value === "@" || value === "#"
}

function endOfTag(text: string, start: number, marker: TagMarker): number {
  const valid = marker === "@" ? MENTION_CHAR : HASHTAG_CHAR
  let end = start + 1
  while (end < text.length && valid.test(text[end])) end++
  return end
}

export function getActiveTag(text: string, start: number, end: number): TagToken | null {
  if (start !== end || start < 1 || start > text.length) return null
  const match = /([@#])([A-Za-z0-9._]*)$/.exec(text.slice(0, start))
  if (!match || !isMarker(match[1])) return null
  const marker = match[1]
  const tokenEnd = endOfTag(text, match.index, marker)
  if (start > tokenEnd || match[2].length > (marker === "@" ? 50 : 100)) return null
  if (marker === "@" && (BEFORE_MENTION.test(text.slice(0, match.index)) || AFTER_MENTION.test(text.slice(tokenEnd)))) return null
  return { marker, value: match[2], start: match.index, end: tokenEnd }
}

export function isTagValue(marker: TagMarker, value: string) {
  return marker === "@" ? /^[A-Za-z0-9._]{3,50}$/.test(value) : /^[A-Za-z0-9_]{1,100}$/.test(value)
}

export function applyTag(text: string, token: TagToken, value: string, maxLength?: number) {
  if (!isTagValue(token.marker, value)) return null
  const suffix = text.slice(token.end)
  const replacement = token.marker + value
  const base = text.slice(0, token.start) + replacement
  const addSpace = !suffix || !/^[\s.,!?;:)\]}]/u.test(suffix)
  const next = base + (addSpace ? " " : "") + suffix
  if (maxLength !== undefined && maxLength >= 0 && next.length > maxLength) {
    if (addSpace && base.length + suffix.length <= maxLength) {
      return { text: base + suffix, caret: base.length }
    }
    return null
  }
  return { text: next, caret: base.length + (addSpace || /^\s/u.test(suffix) ? 1 : 0) }
}

export function parseContentTags(text: string): TagToken[] {
  const tags: TagToken[] = []
  for (const match of text.matchAll(/[@#]/g)) {
    const start = match.index
    const marker = match[0] as TagMarker
    const end = endOfTag(text, start, marker)
    const value = text.slice(start + 1, end)
    if (marker === "@" && (BEFORE_MENTION.test(text.slice(0, start)) || AFTER_MENTION.test(text.slice(end)))) continue
    if (isTagValue(marker, value)) {
      tags.push({ marker, value, start, end })
    }
  }
  return tags
}

export function getTagHref(marker: TagMarker, value: string): string {
  return marker === "@" ? `/u/${encodeURIComponent(value)}` : `/explore?tag=${encodeURIComponent(value.toLowerCase())}`
}
