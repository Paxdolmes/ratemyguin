// Finding a place someone typed, for "Near a place". It uses Nominatim, OpenStreetMap's free
// place search, straight from the visitor's browser. Its usage policy allows one search per
// press of Enter (not search-as-you-type). Only the UK and Ireland are searched, and places
// around the city being looked at come first.

export type FoundPlace = { label: string; lat: number; lng: number }

type Hit = { lat: string; lon: string; name?: string; display_name?: string }

/** The place's own name, or the first part of its full address. */
export function placeLabel(hit: Hit, typed: string): string {
  return hit.name?.trim() || hit.display_name?.split(",")[0]?.trim() || typed.trim()
}

/** The best match for what was typed, or null if nothing in the UK or Ireland matches. */
export async function findPlace(typed: string, near?: { lat: number; lng: number }): Promise<FoundPlace | null> {
  const q = typed.trim()
  if (q.length < 2) return null
  const params = new URLSearchParams({ q, format: "jsonv2", limit: "1", countrycodes: "gb,ie", "accept-language": "en" })
  // Prefer places within about 25 km of the city being looked at, without ruling out the rest.
  if (near) params.set("viewbox", [near.lng - 0.4, near.lat + 0.25, near.lng + 0.4, near.lat - 0.25].map((n) => n.toFixed(3)).join(","))
  let res: Response
  try {
    res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { Accept: "application/json" } })
  } catch {
    throw new Error("Couldn't reach the place search. Check your connection and try again.")
  }
  if (!res.ok) throw new Error("Place search isn't working right now. Try again in a minute.")
  const [hit] = (await res.json()) as Hit[]
  if (!hit) return null
  const lat = Number(hit.lat)
  const lng = Number(hit.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { label: placeLabel(hit, q), lat, lng }
}
