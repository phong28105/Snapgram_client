"use client"

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type RefObject,
  type TextareaHTMLAttributes,
} from "react"
import { applyTag, DEFAULT_HASHTAGS, getActiveTag, isTagValue, type TagToken } from "@/lib/content-tags"
import { contentService } from "@/services/content.service"
import { userService } from "@/services/user.service"

const SUGGESTION_LIMIT = 6
const SEARCH_DELAY = 250

type Field = HTMLInputElement | HTMLTextAreaElement
type OwnProps = {
  value: string
  onValueChange: (value: string) => void
  suggestionsEnabled?: boolean
}
type TagComposerProps = OwnProps & (
  | ({ multiline?: false; inputRef?: RefObject<HTMLInputElement | null> } & Pick<InputHTMLAttributes<HTMLInputElement>, "className" | "maxLength" | "placeholder" | "onFocus">)
  | ({ multiline: true } & Pick<TextareaHTMLAttributes<HTMLTextAreaElement>, "className" | "maxLength" | "placeholder" | "rows">)
)

type Option = { value: string; detail?: string }

function uniqueOptions(options: Option[]): Option[] {
  const seen = new Set<string>()
  return options.filter(({ value }) => {
    if (seen.has(value)) return false
    seen.add(value)
    return true
  }).slice(0, SUGGESTION_LIMIT)
}

async function searchOptions(marker: TagToken["marker"], query: string): Promise<Option[]> {
  if (marker === "@") {
    const result = await userService.searchUsers(query, 0, SUGGESTION_LIMIT + 4)
    return uniqueOptions((result.content ?? [])
      .filter((user) => (!user.role || user.role.toUpperCase() === "USER") && isTagValue("@", user.username))
      .map((user) => ({ value: user.username, detail: user.displayName })))
  }
  const tags = await contentService.searchHashtags(query)
  return uniqueOptions(tags
    .map(({ tag }) => ({ value: tag.replace(/^#/, "").toLowerCase() }))
    .filter(({ value }) => isTagValue("#", value)))
}

/** Radix handles Escape in capture, before the field's React key handler. */
export function deferDialogEscapeToTagComposer(event: globalThis.KeyboardEvent) {
  if (document.activeElement?.matches('[data-tag-composer][aria-expanded="true"], [data-tag-composing]')) {
    event.preventDefault()
  }
}

export function TagComposer(props: TagComposerProps) {
  const { value, onValueChange, suggestionsEnabled = true } = props
  const field = useRef<Field | null>(null)
  const composing = useRef(false)
  const pendingCaret = useRef<{ text: string; caret: number } | null>(null)
  const listId = useId()
  const list = useRef<HTMLDivElement | null>(null)
  const [focused, setFocused] = useState(false)
  const [isComposing, setIsComposing] = useState(false)
  const [selection, setSelection] = useState({ start: 0, end: 0 })
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [highlight, setHighlight] = useState({ key: "", index: 0 })
  const [result, setResult] = useState<{ key: string; options: Option[] } | null>(null)

  const token = focused && !isComposing && suggestionsEnabled
    ? getActiveTag(value, selection.start, selection.end)
    : null
  const tokenKey = token ? `${token.start}:${token.end}:${selection.start}:${token.marker}${token.value}` : ""
  const available = token && dismissed !== tokenKey ? token : null
  const marker = available?.marker
  const query = marker === "#" ? available?.value.toLowerCase() : available?.value
  const searchKey = marker && query !== undefined ? `${marker}${query}` : ""

  useEffect(() => {
    if (!marker || query === undefined || (marker === "#" && !query)) return
    const key = `${marker}${query}`
    let stale = false
    const timer = window.setTimeout(async () => {
      try {
        const options = await searchOptions(marker, query)
        if (!stale) setResult({ key, options })
      } catch {
        // Suggestions aren't required to type or submit text.
        if (!stale) setResult({ key, options: [] })
      }
    }, SEARCH_DELAY)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [marker, query])

  const remoteOptions = searchKey && result?.key === searchKey ? result.options : []
  const defaults = marker === "#"
    ? DEFAULT_HASHTAGS.filter((tag) => tag.startsWith(query ?? "")).map((value) => ({ value }))
    : []
  const options = available
    ? uniqueOptions([...defaults, ...remoteOptions].filter((option) => applyTag(value, available, option.value, props.maxLength)))
    : []
  const open = options.length > 0
  const activeIndex = highlight.key === tokenKey ? Math.min(highlight.index, options.length - 1) : 0

  useEffect(() => {
    if (open) list.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" })
  }, [open, activeIndex, tokenKey])

  useLayoutEffect(() => {
    const pending = pendingCaret.current
    if (pending?.text === value) {
      pendingCaret.current = null
      field.current?.setSelectionRange(pending.caret, pending.caret)
    }
  }, [value])

  const updateSelection = (element: Field) => {
    setSelection({ start: element.selectionStart ?? 0, end: element.selectionEnd ?? 0 })
  }

  const selectOption = (option: Option) => {
    const element = field.current
    if (!element || composing.current) return
    const current = getActiveTag(value, element.selectionStart ?? 0, element.selectionEnd ?? 0)
    if (!available || !current || current.start !== available.start || current.end !== available.end || current.value !== available.value || current.marker !== available.marker) return
    const next = applyTag(value, current, option.value, props.maxLength)
    if (!next) return
    setDismissed(tokenKey)
    setSelection({ start: next.caret, end: next.caret })
    if (next.text === value) element.setSelectionRange(next.caret, next.caret)
    else {
      pendingCaret.current = next
      onValueChange(next.text)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<Field>) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === "Escape" && available) {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
      }
      setDismissed(tokenKey)
      return
    }
    if (!open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      event.stopPropagation()
      const step = event.key === "ArrowDown" ? 1 : -1
      setHighlight({ key: tokenKey, index: (activeIndex + step + options.length) % options.length })
    } else if (event.key === "Enter") {
      event.preventDefault()
      event.stopPropagation()
      selectOption(options[activeIndex])
    }
  }

  const commonProps = {
    value,
    placeholder: props.placeholder,
    className: props.className,
    maxLength: props.maxLength,
    role: "combobox",
    "aria-label": props.placeholder,
    "aria-autocomplete": "list" as const,
    "aria-haspopup": "listbox" as const,
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": open ? `${listId}-${activeIndex}` : undefined,
    "data-tag-composer": "",
    "data-tag-composing": isComposing ? "" : undefined,
    onBlur: () => {
      setFocused(false)
      setDismissed(null)
      setHighlight({ key: "", index: 0 })
    },
    onSelect: (event: React.SyntheticEvent<Field>) => updateSelection(event.currentTarget),
    onChange: (event: React.ChangeEvent<Field>) => {
      setDismissed(null)
      updateSelection(event.currentTarget)
      onValueChange(event.currentTarget.value)
    },
    onCompositionStart: () => {
      composing.current = true
      setIsComposing(true)
    },
    onCompositionEnd: (event: React.CompositionEvent<Field>) => {
      composing.current = false
      setIsComposing(false)
      updateSelection(event.currentTarget)
    },
    onKeyDown: handleKeyDown,
  }

  return (
    <div className={`relative min-w-0 ${props.multiline ? "w-full" : "flex flex-1"}`}>
      {props.multiline ? (
        <textarea
          {...commonProps}
          ref={(element) => { field.current = element }}
          rows={props.rows}
          onFocus={(event) => {
            updateSelection(event.currentTarget)
            setFocused(true)
          }}
        />
      ) : (
        <input
          {...commonProps}
          type="text"
          ref={(element) => {
            field.current = element
            if (props.inputRef) props.inputRef.current = element
          }}
          onFocus={(event) => {
            props.onFocus?.(event)
            if (event.currentTarget === document.activeElement) {
              updateSelection(event.currentTarget)
              setFocused(true)
            }
          }}
        />
      )}
      {open && (
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={marker === "@" ? "Gợi ý tài khoản" : "Gợi ý hashtag"}
          className={`absolute left-0 z-20 max-h-36 w-full min-w-32 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg ${props.multiline ? "top-full mt-1" : "bottom-full mb-1"}`}
        >
          {options.map((option, index) => (
            <div
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs ${index === activeIndex ? "bg-accent text-accent-foreground" : ""}`}
              onPointerDown={(event) => event.preventDefault()}
              onMouseEnter={() => setHighlight({ key: tokenKey, index })}
              onClick={() => selectOption(option)}
            >
              <span className="truncate font-semibold">{marker}{option.value}</span>
              {option.detail && <span className="truncate text-muted-foreground">{option.detail}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
