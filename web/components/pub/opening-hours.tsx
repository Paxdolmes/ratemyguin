"use client"

import { ChevronDown, Clock } from "lucide-react"
import { openState, parseHours, weekLines } from "@/lib/hours"

/** Open now, or when it opens next, with the week underneath. Hours we can't read for sure
 *  are shown as written. */
export function OpeningHours({ hours }: { hours: string }) {
  const parsed = parseHours(hours)
  const state = openState(parsed)
  if (!parsed || !state) {
    return (
      <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
        <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{hours}</span>
      </p>
    )
  }
  const tint = state.open ? "text-pub" : "text-muted-foreground"
  return (
    <details className="group text-sm">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
        <Clock className={`size-4 shrink-0 ${tint}`} aria-hidden="true" />
        <span className={`font-semibold ${tint}`}>{state.label}</span>
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
        <span className="sr-only">Show opening hours</span>
      </summary>
      <dl className="mt-2 grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-0.5 pl-6">
        {weekLines(parsed).map((l) => (
          <div key={l.days} className="contents">
            <dt className="text-muted-foreground">{l.days}</dt>
            <dd>{l.times}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 pl-6 text-xs text-muted-foreground">Bank holiday hours may differ.</p>
    </details>
  )
}
