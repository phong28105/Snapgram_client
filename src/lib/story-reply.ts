const STORY_ID_AT_END = /(?:^|&)storyId=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i
const CHAT_MEDIA_URL_LIMIT = 1000

export function readStoryReplyMedia(value?: string | null) {
  const mediaUrl = value?.trim() || ""
  const hashIndex = mediaUrl.indexOf("#")
  if (hashIndex < 0) return { mediaUrl }

  const fragment = mediaUrl.slice(hashIndex + 1)
  const match = STORY_ID_AT_END.exec(fragment)
  if (!match) return { mediaUrl }

  const originalFragment = fragment.slice(0, match.index)
  return {
    mediaUrl: mediaUrl.slice(0, hashIndex) + (originalFragment ? `#${originalFragment}` : ""),
    storyId: match[1],
  }
}

export function attachStoryId(mediaUrl: string, storyId: string) {
  const { mediaUrl: url } = readStoryReplyMedia(mediaUrl)
  // A fragment travels with the chat message. Browsers omit it from media requests.
  const referenced = `${url}${url.includes("#") ? "&" : "#"}storyId=${storyId}`
  return referenced.length <= CHAT_MEDIA_URL_LIMIT ? referenced : url
}
