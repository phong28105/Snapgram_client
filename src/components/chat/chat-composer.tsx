"use client"

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react"
import { Loader2, Send, X } from "lucide-react"
import { MediaPicker, type PickedMedia } from "@/components/ui/media-picker"

const MAX_LENGTH = 4_000
const HISTORY_LIMIT = 50

type Draft = { text: string; image: File | null; start: number; end: number }
const EMPTY: Draft = { text: "", image: null, start: 0, end: 0 }

interface Props {
  busy: boolean
  onSend: (text: string, image: File | null) => Promise<boolean>
  onPick: (media: PickedMedia) => Promise<void>
  onTyping: (typing: boolean) => void
  onResize: () => void
}

export function ChatComposer({ busy, onSend, onPick, onTyping, onResize }: Props) {
  const [draft, setDraft] = useState(EMPTY)
  const [preview, setPreview] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const current = useRef(EMPTY)
  const undo = useRef<Draft[]>([])
  const redo = useRef<Draft[]>([])
  const selection = useRef<Draft | null>(null)
  const composing = useRef(false)
  const compositionStart = useRef<Draft | null>(null)
  const sending = useRef(false)
  const mounted = useRef(false)
  const disabled = submitting || busy

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!draft.image) {
      setPreview(null)
      return
    }
    const url = URL.createObjectURL(draft.image)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [draft.image])

  useLayoutEffect(() => {
    const el = textarea.current
    if (el && selection.current) {
      el.setSelectionRange(selection.current.start, selection.current.end)
      selection.current = null
    }
  }, [draft])

  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return
    const resize = () => {
      const previous = el.offsetHeight
      const scroll = el.scrollTop
      el.style.height = "auto"
      const base = el.offsetHeight
      const border = base - el.clientHeight
      el.style.height = `${Math.min(base + 80, Math.max(base, el.scrollHeight + border))}px`
      el.scrollTop = scroll
      if (previous !== el.offsetHeight) onResize()
    }
    resize()
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      resize()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [draft.text, onResize])

  const remember = (previous: Draft) => {
    undo.current = [...undo.current.slice(1 - HISTORY_LIMIT), previous]
    redo.current = []
  }

  const apply = (next: Draft, restoreCaret = false) => {
    if (restoreCaret) selection.current = next
    current.current = next
    setDraft(next)
    onTyping(Boolean(next.text.trim()))
  }

  const edit = (next: Draft, restoreCaret = false) => {
    if (current.current.text === next.text && current.current.image === next.image) return
    if (!composing.current) remember(current.current)
    apply(next, restoreCaret)
  }

  const moveHistory = (redoing: boolean) => {
    const from = redoing ? redo : undo
    const to = redoing ? undo : redo
    const next = from.current.pop()
    if (!next) return
    to.current.push(current.current)
    apply({ ...next }, true)
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const image = Array.from(event.clipboardData.items)
      .find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile()
      ?? Array.from(event.clipboardData.files).find((file) => file.type.startsWith("image/"))
    if (!image) return
    event.preventDefault()
    if (disabled || sending.current) return
    edit({ ...current.current, image, start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "z") {
      event.preventDefault()
      if (!disabled) moveHistory(event.shiftKey)
      return
    }
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return
    if (event.shiftKey && !event.altKey) return // Native multiline shortcut also works.
    event.preventDefault()
    if (disabled || sending.current) return
    if (event.altKey) {
      const { selectionStart: start, selectionEnd: end } = event.currentTarget
      const { text, image } = current.current
      if (text.length - (end - start) >= MAX_LENGTH) return
      edit({ text: `${text.slice(0, start)}\n${text.slice(end)}`, image, start: start + 1, end: start + 1 }, true)
    } else {
      event.currentTarget.form?.requestSubmit()
    }
  }

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault()
        if (disabled || sending.current || composing.current) return
        const { text, image } = current.current
        if (!text.trim() && !image) return
        sending.current = true
        setSubmitting(true)
        try {
          if (await onSend(text.trim(), image) && mounted.current) {
            undo.current = []
            redo.current = []
            apply(EMPTY)
          }
        } finally {
          sending.current = false
          if (mounted.current) setSubmitting(false)
        }
      }}
      className="p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] border-t border-border flex flex-col gap-2 shrink-0 bg-background"
    >
      {draft.image && preview && (
        <div className="relative self-start">
          <img src={preview} alt="Ảnh đính kèm" className="w-16 h-16 rounded-lg object-cover" />
          <button type="button" disabled={disabled} aria-label="Gỡ ảnh đính kèm"
            className="absolute right-0 top-0 rounded-full bg-background p-1 shadow"
            onClick={() => edit({ ...current.current, image: null })}>
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2 min-w-0">
        <MediaPicker onPick={onPick} disabled={disabled} />
        <textarea
          ref={textarea}
          rows={1}
          maxLength={MAX_LENGTH}
          value={draft.text}
          readOnly={disabled}
          onSelect={(event) => {
            if (event.currentTarget.value !== current.current.text) return
            const { selectionStart, selectionEnd } = event.currentTarget
            current.current = { ...current.current, start: selectionStart, end: selectionEnd }
          }}
          onChange={(event) => {
            const { value, selectionStart, selectionEnd } = event.currentTarget
            edit({ ...current.current, text: value, start: selectionStart, end: selectionEnd })
          }}
          onCompositionStart={() => {
            composing.current = true
            compositionStart.current = current.current
          }}
          onCompositionEnd={() => {
            composing.current = false
            const before = compositionStart.current
            compositionStart.current = null
            if (before && before.text !== current.current.text) remember(before)
          }}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          onBlur={() => onTyping(false)}
          aria-label="Nhập tin nhắn"
          placeholder="Nhắn tin…"
          className="flex-1 min-w-0 box-border resize-none overflow-y-auto bg-muted/60 px-3.5 py-2 rounded-2xl text-xs outline-none focus:ring-1 focus:ring-primary border border-transparent focus:border-primary/40 [scrollbar-color:transparent_transparent] hover:[scrollbar-color:auto] focus:[scrollbar-color:auto]"
        />
        <button type="submit" disabled={(!draft.text.trim() && !draft.image) || disabled}
          className="p-2 rounded-full bg-primary text-primary-foreground disabled:opacity-40 hover:opacity-90 transition shrink-0" aria-label="Gửi">
          {disabled ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </div>
    </form>
  )
}
