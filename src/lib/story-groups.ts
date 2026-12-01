interface GroupableStory {
  id: string
  authorId?: string
  viewedByMe?: boolean
}

export function groupStoriesByAuthor<T extends GroupableStory>(newestFirst: readonly T[]) {
  const groups = new Map<string, T[]>()
  const seen = new Set<string>()

  for (const story of newestFirst) {
    if (seen.has(story.id)) continue
    seen.add(story.id)

    const key = story.authorId ? `author:${story.authorId}` : `story:${story.id}`
    const group = groups.get(key)
    if (group) group.push(story)
    else groups.set(key, [story])
  }

  return Array.from(groups, ([key, stories]) => {
    const [latest] = stories
    return {
      key,
      latest,
      stories: stories.reverse(),
      allViewed: stories.every((story) => story.viewedByMe),
    }
  })
}
