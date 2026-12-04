"use client"

import { Search } from "lucide-react"
import { useState, type FormEvent } from "react"
import { findPlace, type FoundPlace } from "@/lib/geocode"
import { cn } from "@/lib/utils"

/** "Near a place": type somewhere, press Enter, and the page shows what's around it. */
export function PlaceSearch({
  active,
  near,
  onFound,
  className,
}: {
  /** The place being shown, if any. */
  active?: FoundPlace | null
  /** Where to look first: the city on screen. */
  near?: { lat: number; lng: number }
  onFound: (place: FoundPlace) => void
  className?: string
}) {
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const search = async (e: FormEvent) => {
    e.preventDefault()
    const typed = text.trim()
    if (!typed || busy) return
    setBusy(true)
    setProblem(null)
    try {
      const found = await findPlace(typed, near)
      if (found) {
        onFound(found)
        setText("")
      } else {
        setProblem(`Couldn't find “${typed}” in the UK or Ireland. Try a street, area or postcode.`)
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Place search isn't working right now.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form role="search" aria-label="Pubs near a place" onSubmit={search} className={cn("flex flex-col gap-1", className)}>
      <div
        className={cn(
          "inline-flex h-10 items-center gap-2 rounded-full border pl-4 pr-1 transition-colors focus-within:outline-2 focus-within:outline-pub",
          active ? "border-stout bg-stout text-cream" : "border-border bg-paper text-foreground hover:border-stout/40",
        )}
      >
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={active ? `Near ${active.label}` : "Near a place"}
          aria-label="Find pubs near a place, street or postcode"
          enterKeyHint="search"
          autoComplete="off"
          className={cn(
            "w-36 min-w-0 bg-transparent font-display text-base font-semibold outline-none sm:w-44",
            active ? "placeholder:text-cream" : "placeholder:text-foreground",
          )}
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className={cn(
            "h-8 shrink-0 rounded-full px-3 text-sm font-semibold disabled:opacity-50",
            active ? "bg-cream text-stout" : "bg-stout text-cream hover:bg-pub",
          )}
        >
          {busy ? "Finding…" : "Go"}
        </button>
      </div>
      {problem && (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          {problem}
        </p>
      )}
    </form>
  )
}
