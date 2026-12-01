import assert from "node:assert/strict"
import { test } from "node:test"
import { attachStoryId, readStoryReplyMedia } from "../src/lib/story-reply.ts"

const storyId = "2a8fd5e0-5b26-4d1d-852a-2d632c363e3e"

test("keeps the story id alongside the media URL without losing a query or fragment", () => {
  const mediaUrl = "https://storage.example.com/story.mp4?signature=abc#t=0.1"
  const stored = attachStoryId(mediaUrl, storyId)

  assert.deepEqual(readStoryReplyMedia(stored), { mediaUrl, storyId })
  assert.equal(attachStoryId(stored, storyId), stored)
  assert.deepEqual(readStoryReplyMedia(attachStoryId("/story.jpg", storyId)), {
    mediaUrl: "/story.jpg",
    storyId,
  })
})

test("supports old media-only replies and respects the chat URL limit", () => {
  const legacy = "/story.jpg?storyId=" + storyId
  assert.deepEqual(readStoryReplyMedia(legacy), { mediaUrl: legacy })
  assert.deepEqual(readStoryReplyMedia(null), { mediaUrl: "" })

  const longUrl = "/story.jpg?signature=".padEnd(1000, "a")
  assert.equal(attachStoryId(longUrl, storyId), longUrl)
})
