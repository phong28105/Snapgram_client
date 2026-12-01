"use client"

import Link from "next/link"
import { Fragment, type MouseEvent } from "react"
import { getTagHref, parseContentTags } from "@/lib/content-tags"

interface TaggedTextProps {
  text?: string | null
  /** A normal document navigation resets Next's intercepted modal slot. */
  fromInterceptedRoute?: boolean
}

const tagClass = "font-medium text-primary hover:underline focus-visible:underline"
const stopClick = (event: MouseEvent<HTMLAnchorElement>) => event.stopPropagation()

export function TaggedText({ text, fromInterceptedRoute }: TaggedTextProps) {
  if (!text) return null
  const tags = parseContentTags(text)
  if (!tags.length) return text

  let offset = 0
  return (
    <>
      {tags.map(({ marker, value, start, end }) => {
        const preceding = text.slice(offset, start)
        offset = end
        const href = getTagHref(marker, value)
        const label = text.slice(start, end)
        return (
          <Fragment key={start}>
            {preceding}
            {fromInterceptedRoute ? (
              <a href={href} className={tagClass} onClick={stopClick}>{label}</a>
            ) : (
              <Link href={href} className={tagClass} onClick={stopClick}>{label}</Link>
            )}
          </Fragment>
        )
      })}
      {text.slice(offset)}
    </>
  )
}
