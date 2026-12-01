import assert from "node:assert/strict"
import { test } from "node:test"
import { groupStoriesByAuthor } from "../src/lib/story-groups.ts"

test("groups interleaved stories by author and plays each group oldest first", () => {
  const newest = { id: "alex-new", authorId: "alex", viewedByMe: false }
  const other = { id: "linh", authorId: "linh", viewedByMe: true }
  const oldest = { id: "alex-old", authorId: "alex", viewedByMe: true }

  assert.deepEqual(groupStoriesByAuthor([newest, other, oldest, newest]), [
    { key: "author:alex", latest: newest, stories: [oldest, newest], allViewed: false },
    { key: "author:linh", latest: other, stories: [other], allViewed: true },
  ])
  assert.equal(groupStoriesByAuthor([{ ...newest, viewedByMe: true }, oldest])[0].allViewed, true)
})

test("keeps stories with no author id separate", () => {
  const groups = groupStoriesByAuthor([{ id: "missing-1" }, { id: "missing-2" }])
  assert.deepEqual(groups.map((group) => group.stories.map((story) => story.id)), [
    ["missing-1"], ["missing-2"],
  ])
})
