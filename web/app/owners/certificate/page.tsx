"use client"

// A printable award certificate for a pub's window or bar: its award, its Excellence Index and a
// QR code that opens its page on ratemyGuin. Everything on it is public, so anyone can open it,
// but only pubs that hold an award get one. Print it, or save it as a PDF from the print dialog.
import qrcode from "qrcode-generator"
import { useSearchParams } from "next/navigation"
import { Suspense, useEffect, useMemo, useState } from "react"
import { AwardMedallion } from "@/components/brand/award-medallion"
import { loadPub } from "@/lib/live"
import { BAND_LABEL, bandFor, pubHref, type Pub } from "@/lib/pubs"

const AWARD_MIN_RATINGS = 10

function QrCode({ url, size = 132 }: { url: string; size?: number }) {
  const cells = useMemo(() => {
    const qr = qrcode(0, "M")
    qr.addData(url)
    qr.make()
    const n = qr.getModuleCount()
    const dark: [number, number][] = []
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark.push([c, r])
    return { n, dark }
  }, [url])
  return (
    <svg width={size} height={size} viewBox={`-2 -2 ${cells.n + 4} ${cells.n + 4}`} role="img" aria-label={`QR code for ${url}`} shapeRendering="crispEdges">
      <rect x={-2} y={-2} width={cells.n + 4} height={cells.n + 4} fill="#fff" />
      {cells.dark.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#17110D" />
      ))}
    </svg>
  )
}

function Certificate() {
  const id = useSearchParams().get("pub")
  const [pub, setPub] = useState<Pub | null | undefined>(undefined)
  useEffect(() => {
    if (!id) return setPub(null)
    loadPub(id).then(setPub).catch(() => setPub(null))
  }, [id])

  if (pub === undefined) return <div className="mx-auto my-16 h-96 w-full max-w-2xl animate-pulse rounded-3xl bg-cream" />
  const band = pub ? bandFor(pub.index) : "unbanded"
  if (!pub || pub.closed || band === "unbanded" || pub.ratingsLastYear < AWARD_MIN_RATINGS) {
    return (
      <main className="mx-auto flex max-w-2xl flex-col gap-3 px-4 py-16">
        <h1 className="font-display text-4xl font-semibold">No certificate yet</h1>
        <p className="text-muted-foreground">
          Certificates are for pubs holding a ratemyGuin award: an Excellence Index of 80 or more from at least {AWARD_MIN_RATINGS} pints rated in the
          last year.
        </p>
      </main>
    )
  }
  const tier = band === "exceptional" ? "exceptional" : band === "gold" ? "goldStandard" : "highlyRecommended"
  const link = `https://ratemyguin.com${pubHref(pub)}`
  const month = new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" })

  return (
    <main className="flex flex-col items-center gap-6 px-4 py-10 print:p-0">
      <article className="flex aspect-[210/297] w-full max-w-[600px] flex-col items-center justify-between rounded-[28px] border-[10px] border-double border-stout bg-paper px-10 py-12 text-center text-stout print:max-w-none print:rounded-none print:border-[14px]">
        <p className="font-display text-2xl font-semibold">
          ratemy<span className="text-pub">Guin</span> Awards
        </p>
        <AwardMedallion tier={tier} variant="gold" size={170} />
        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-pub">{BAND_LABEL[band]}</p>
          <h1 className="font-display text-5xl font-semibold leading-tight text-balance">{pub.name}</h1>
          <p className="text-muted-foreground">{[pub.area, pub.city].filter((x, i, a) => x && a.indexOf(x) === i).join(", ")}</p>
        </div>
        <p className="max-w-sm text-sm leading-relaxed">
          Excellence Index <strong className="tabular-nums">{pub.index}</strong> out of 100, from {pub.ratingsLastYear} pints rated by drinkers in the last
          year. {month}.
        </p>
        <div className="flex items-center gap-4 text-left">
          <QrCode url={link} />
          <p className="max-w-[12rem] text-sm leading-snug">
            <strong>Scan to see what drinkers say</strong>, and rate your pint here.
          </p>
        </div>
        <p className="text-[11px] text-muted-foreground">Independent award. Not official Guinness recognition.</p>
      </article>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex h-12 items-center rounded-full bg-stout px-6 font-semibold text-cream hover:bg-pub print:hidden"
      >
        Print, or save as a PDF
      </button>
    </main>
  )
}

export default function CertificatePage() {
  return (
    <Suspense fallback={<div className="mx-auto my-16 h-96 w-full max-w-2xl animate-pulse rounded-3xl bg-cream" />}>
      <Certificate />
    </Suspense>
  )
}
