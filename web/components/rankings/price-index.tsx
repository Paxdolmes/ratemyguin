"use client"

import { useEffect, useState } from "react"
import { priceIndex } from "@/lib/live"

const monthName = (m: string) => new Date(m).toLocaleDateString("en-GB", { month: "long" })
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`

/** What a pint of Guinness costs in a city: the middle price drinkers paid each month. */
export function PriceIndex({ city = "London" }: { city?: string }) {
  const [months, setMonths] = useState<{ month: string; pence: number; pints: number }[]>([])
  useEffect(() => {
    priceIndex(city).then(setMonths).catch(() => {})
  }, [city])
  if (months.length === 0) return null
  const last = months[months.length - 1]
  const before = months.length > 1 ? months[months.length - 2] : null
  const change = before ? last.pence - before.pence : 0
  const top = Math.max(...months.map((m) => m.pence))
  const low = Math.min(...months.map((m) => m.pence))
  return (
    <section aria-labelledby="price-heading" className="mt-4 flex flex-col gap-3 rounded-2xl border border-border bg-paper p-5 md:p-6">
      <h2 id="price-heading" className="text-sm font-semibold text-muted-foreground">
        What a pint of Guinness costs in {city}
      </h2>
      <p className="flex items-end gap-3">
        <span className="font-display text-5xl font-semibold tabular-nums">{pounds(last.pence)}</span>
        {before && change !== 0 && (
          <span className={change > 0 ? "mb-1.5 text-sm text-destructive" : "mb-1.5 text-sm text-pub"}>
            {change > 0 ? "Up" : "Down"} {Math.abs(change)}p on {monthName(before.month)}
          </span>
        )}
      </p>
      {months.length > 1 && (
        <ol className="flex h-10 items-end gap-1" aria-label="Monthly prices">
          {months.map((m) => (
            <li
              key={m.month}
              title={`${monthName(m.month)}: ${pounds(m.pence)}`}
              aria-label={`${monthName(m.month)}: ${pounds(m.pence)}`}
              className={m === last ? "flex-1 rounded-sm bg-pub" : "flex-1 rounded-sm bg-cream"}
              style={{ height: 8 + (top === low ? 16 : ((m.pence - low) / (top - low)) * 32) }}
            />
          ))}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">
        The middle price paid in {monthName(last.month)}, from {last.pints} pints rated with a price.
      </p>
    </section>
  )
}
