import assert from "node:assert/strict"
import { test } from "node:test"
import { applyTag, DEFAULT_HASHTAGS, getActiveTag, getTagHref, parseContentTags } from "../src/lib/content-tags.ts"

test("caret identifies bare markers and an active prefix without consuming surrounding text", () => {
  assert.deepEqual(getActiveTag("@", 1, 1), { marker: "@", value: "", start: 0, end: 1 })
  assert.deepEqual(getActiveTag("#", 1, 1), { marker: "#", value: "", start: 0, end: 1 })
  const text = "Hello @ali_123, again #later"
  assert.deepEqual(getActiveTag(text, 10, 10), { marker: "@", value: "ali", start: 6, end: 14 })
  assert.equal(getActiveTag(text, 7, 10), null)
  assert.equal(getActiveTag("name+label@example.com", 17, 17), null)
})

test("selection inserts exact plain text and restores the caret without losing a suffix", () => {
  const text = "Hello @ali_123, again #later"
  assert.deepEqual(applyTag(text, getActiveTag(text, 10, 10), "Alice.One"), {
    text: "Hello @Alice.One, again #later", caret: 16,
  })
  assert.deepEqual(applyTag("#da", getActiveTag("#da", 3, 3), "dalat"), { text: "#dalat ", caret: 7 })
  assert.deepEqual(applyTag("#da", getActiveTag("#da", 3, 3), "dalat", 6), { text: "#dalat", caret: 6 })
  assert.equal(applyTag("#da", getActiveTag("#da", 3, 3), "dalat", 5), null)
  assert.equal(applyTag("@ali", getActiveTag("@ali", 4, 4), "Alice/evil"), null)
})

test("renders only backend-compatible tag tokens with local destinations", () => {
  const text = '<script>const mail="a+b@example.com"</script> (@Mixed.Case_1), #SaiGon_2026 #ĐàLạt @ab @nameé'
  const tags = parseContentTags(text)
  assert.deepEqual(tags.map(({ marker, value }) => getTagHref(marker, value)), [
    "/u/Mixed.Case_1", "/explore?tag=saigon_2026",
  ])
  assert.deepEqual(tags.map(({ start, end }) => text.slice(start, end)), ["@Mixed.Case_1", "#SaiGon_2026"])
  assert.deepEqual(DEFAULT_HASHTAGS, ["xuhuong", "dalat", "saigon", "vietnam"])
  assert.deepEqual(parseContentTags(`@${"z".repeat(51)} #${"z".repeat(101)}`), [])
})
