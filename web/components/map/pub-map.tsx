"use client"

import "leaflet/dist/leaflet.css"
import "react-leaflet-cluster/dist/assets/MarkerCluster.css"
import L from "leaflet"
import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"
import { CircleMarker, MapContainer, Marker, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet"
import MarkerClusterGroup from "react-leaflet-cluster"
import { BAND_LABEL, bandFor, excellenceIndex, formatPrice, pubHref, type Pub } from "@/lib/pubs"

export type PubMapProps = {
  pubs: Pub[]
  unrated: [number, number, string?, string?][] // lat, lng, pub id, name
  center: [number, number]
  zoom: number
  activeSlug?: string | null
  onSelect?: (slug: string) => void
  userLocation?: { lat: number; lng: number } | null
  /** Highlights one spot, such as the pub on its own page. */
  focus?: [number, number] | null
}

function pinIcon(score: number, active: boolean) {
  const band = bandFor(score)
  return L.divIcon({
    className: "",
    html: `<div class="rmg-pin rmg-pin--${band}${active ? " rmg-pin--active" : ""}" aria-label="${score} ${BAND_LABEL[band]}">${score}</div>`,
    iconSize: [36, 30],
    iconAnchor: [18, 30],
    popupAnchor: [0, -28],
  })
}

function clusterIcon(cluster: L.MarkerCluster) {
  const markers = cluster.getAllChildMarkers()
  const best = Math.max(
    ...markers.map((m) => (m.options as L.MarkerOptions & { score?: number }).score ?? 0),
  )
  return L.divIcon({
    className: "",
    html: `<div class="rmg-cluster"><span>${markers.length}</span><small>top ${best}</small></div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  })
}

const userIcon = L.divIcon({
  className: "",
  html: `<div style="width:16px;height:16px;border-radius:999px;background:var(--pub-light);border:3px solid var(--paper);box-shadow:0 0 0 6px color-mix(in oklab, var(--pub-light) 30%, transparent)"></div>`,
  iconSize: [16, 16],
  iconAnchor: [8, 8],
})

function UnratedLayer({ points, onSelect }: { points: [number, number, string?, string?][]; onSelect?: (id: string) => void }) {
  const map = useMap()
  useEffect(() => {
    const renderer = L.canvas({ padding: 0.5 })
    const group = L.layerGroup()
    for (const [lat, lng, id, name] of points) {
      // A pint seen from above: stout with a cream rim.
      const dot = L.circleMarker([lat, lng], {
        renderer,
        radius: 5.5,
        stroke: true,
        color: "#F6EEDC",
        weight: 2,
        fillColor: "#17110D",
        fillOpacity: 0.9,
        interactive: Boolean(id),
      })
      if (id) {
        if (name) dot.bindTooltip(`${name.replace(/</g, "&lt;")} · not yet rated`, { direction: "top" })
        dot.on("click", () => onSelect?.(id))
      }
      dot.addTo(group)
    }
    group.addTo(map)
    return () => {
      group.remove()
    }
  }, [map, points, onSelect])

  // Zoomed in to street level, the unrated pubs in view show their names.
  useEffect(() => {
    const names = L.layerGroup().addTo(map)
    const draw = () => {
      names.clearLayers()
      if (map.getZoom() < NAME_ZOOM) return
      const bounds = map.getBounds()
      let shown = 0
      for (const [lat, lng, id, name] of points) {
        if (!id || !name || !bounds.contains([lat, lng])) continue
        L.tooltip([lat, lng], { permanent: true, direction: "top", offset: [0, -6], className: "rmg-name" })
          .setContent(name.replace(/&/g, "&amp;").replace(/</g, "&lt;"))
          .addTo(names)
        if (++shown >= 80) break
      }
    }
    draw()
    map.on("moveend zoomend", draw)
    return () => {
      map.off("moveend zoomend", draw)
      names.remove()
    }
  }, [map, points])
  return null
}

/** From this zoom (about street level) pubs show their names. */
const NAME_ZOOM = 16

function ZoomWatcher({ onZoom }: { onZoom: (z: number) => void }) {
  useMapEvents({ zoomend: (e) => onZoom(e.target.getZoom()) })
  return null
}

function ViewController({ center, zoom }: { center: [number, number]; zoom: number }) {
  const map = useMap()
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    map.flyTo(center, zoom, { duration: 0.8 })
  }, [map, center, zoom])
  return null
}

function SizeWatcher() {
  const map = useMap()
  useEffect(() => {
    const el = map.getContainer()
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el)
    return () => ro.disconnect()
  }, [map])
  return null
}

export default function PubMap({ pubs, unrated, center, zoom, activeSlug, onSelect, userLocation, focus }: PubMapProps) {
  const [mapZoom, setMapZoom] = useState(zoom)
  const rated = useMemo(
    () =>
      pubs
        .map((p) => ({ pub: p, score: excellenceIndex(p) }))
        .filter((x): x is { pub: Pub; score: number } => x.score !== null),
    [pubs],
  )

  return (
    <MapContainer
      center={center}
      zoom={zoom}
      scrollWheelZoom
      preferCanvas
      className="size-full"
      attributionControl
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        className="rmg-tiles"
        maxZoom={19}
      />
      <UnratedLayer points={unrated} onSelect={onSelect} />
      {focus && (
        <CircleMarker
          center={focus}
          radius={11}
          pathOptions={{ color: "#17110D", weight: 3, fillColor: "#D4A94A", fillOpacity: 1 }}
        />
      )}
      <MarkerClusterGroup
        chunkedLoading
        showCoverageOnHover={false}
        maxClusterRadius={44}
        disableClusteringAtZoom={15}
        iconCreateFunction={clusterIcon}
      >
        {rated.map(({ pub, score }) => (
          <Marker
            key={pub.slug}
            position={[pub.lat, pub.lng]}
            icon={pinIcon(score, activeSlug === pub.slug)}
            zIndexOffset={activeSlug === pub.slug ? 1000 : score}
            title={`${pub.name}, ${score}`}
            {...({ score } as object)}
            eventHandlers={{ click: () => onSelect?.(pub.slug) }}
          >
            {mapZoom >= NAME_ZOOM && (
              <Tooltip permanent direction="top" offset={[0, -30]} className="rmg-name">
                {pub.name}
              </Tooltip>
            )}
            <Popup>
              <div className="flex min-w-44 flex-col gap-1">
                <span className="font-display text-base font-bold leading-tight text-stout">{pub.name}</span>
                <span className="text-xs text-muted-foreground">
                  {pub.area} · {formatPrice(pub)}
                </span>
                <span className="text-xs font-medium text-stout">
                  {score} · {BAND_LABEL[bandFor(score)]}
                </span>
                <Link href={pubHref(pub)} className="mt-1 text-xs font-semibold text-pub underline-offset-2 hover:underline">
                  View pub
                </Link>
              </div>
            </Popup>
          </Marker>
        ))}
      </MarkerClusterGroup>
      {userLocation && <Marker position={[userLocation.lat, userLocation.lng]} icon={userIcon} title="You are here" />}
      <ViewController center={center} zoom={zoom} />
      <ZoomWatcher onZoom={setMapZoom} />
      <SizeWatcher />
    </MapContainer>
  )
}
