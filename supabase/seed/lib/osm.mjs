// Turning OpenStreetMap pubs into rows for the weekly import. Pure functions, tested in osm.test.mjs.
// Data © OpenStreetMap contributors, ODbL.
import { jsonb, lit } from './db.mjs';

export const AREAS = {
  // south, west, north, east
  london: { bbox: [51.28, -0.51, 51.70, 0.33], city: 'London', country: 'United Kingdom' },
  dublin: { bbox: [53.22, -6.45, 53.43, -6.04], city: 'Dublin', country: 'Ireland' },
};

/** Every pub (points, buildings and the odd multipolygon) in an area, with centres for shapes. */
export function overpassQuery(area) {
  const [s, w, n, e] = area.bbox;
  return `[out:json][timeout:180];nwr["amenity"="pub"](${s},${w},${n},${e});out center tags;`;
}

/**
 * Overpass answers 200 even when a query timed out or ran out of memory, with whatever it had
 * by then and a "remark". A partial list would look like a wave of closures, so refuse it.
 */
export function checkComplete(json) {
  const remark = json?.remark ?? '';
  if (/error|timed out|out of memory|abort/i.test(remark)) throw new Error(`Overpass gave a partial answer: ${remark}`);
  if (!Array.isArray(json?.elements)) throw new Error('Overpass answer has no elements');
}

const yes = (t, k) => Boolean(t[k]) && t[k] !== 'no';

/** One pub as a row for private.osm_pub_import, or null if it has no name or position. */
export function pubRow(el, area) {
  const t = el.tags ?? {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  const name = t.name?.trim();
  if (!name || lat == null || lon == null) return null;
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const commons = t.wikimedia_commons?.startsWith('File:')
    ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(t.wikimedia_commons.slice(5))}?width=800`
    : null;
  const features = [
    (yes(t, 'beer_garden') || t.outdoor_seating === 'yes' || t.garden === 'yes') && 'beer_garden',
    (yes(t, 'food') || t.cuisine || t.kitchen === 'yes') && 'food',
    (t.tv === 'yes' || yes(t, 'sport:tv') || /football|soccer|rugby/.test(t.sport ?? '')) && 'sport',
    (t.music === 'no' || t.tv === 'no') && 'quiet',
    t.wheelchair === 'yes' && 'step_free',
  ].filter(Boolean);
  // What the map itself records about what a pub is like (never guessed from its name): a
  // listed or historic building is Traditional; live music or karaoke is Lively.
  const vibes = [
    (yes(t, 'heritage') || yes(t, 'listed_status') || yes(t, 'HE_ref') || yes(t, 'historic')) && 'Traditional',
    (t.live_music === 'yes' || t.karaoke === 'yes') && 'Lively',
  ].filter(Boolean);
  const phone = (t.phone || t['contact:phone'] || '').split(';')[0].trim();
  const website = t.website || t['contact:website'] || null;
  return {
    osm_id: `${el.type}/${el.id}`,
    name,
    address: street || t['addr:place'] || t['addr:postcode'] || area.city,
    neighbourhood: t['addr:suburb'] || t['addr:district'] || t['addr:neighbourhood'] || null,
    country: area.country,
    lon,
    lat,
    opening_hours: t.opening_hours || null,
    website: website && /^https?:\/\//i.test(website) ? website : website ? `https://${website}` : null,
    brand: t.brand || t.operator || null,
    brand_wikidata: t['brand:wikidata'] || null,
    image_url: t.image?.startsWith('http') ? t.image : commons,
    osm_features: features,
    osm_vibes: vibes,
    opened_on: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(t.start_date ?? '') ? `${t.start_date}-01-01`.slice(0, 10) : null,
    phone: phone && phone.length <= 40 ? phone : null,
    reservation: ['yes', 'no', 'required', 'recommended'].includes(t.reservation) ? t.reservation : null,
  };
}

/** All the pubs in an Overpass answer, one row per OpenStreetMap id. */
export function pubRows(elements, area) {
  const rows = new Map();
  for (const el of elements) {
    const row = pubRow(el, area);
    if (row) rows.set(row.osm_id, row);
  }
  return [...rows.values()];
}

/** SQL that puts rows into the staging table for one import run. */
export function stagingSql(run, rows) {
  const data = rows.map(({ lon, lat, ...r }) => ({ ...r, location: `SRID=4326;POINT(${Number(lon)} ${Number(lat)})` }));
  return `insert into private.osm_pub_import (run_id, osm_id, name, address, neighbourhood, country, location,
    opening_hours, website, brand, brand_wikidata, image_url, osm_features, osm_vibes, opened_on, phone, reservation)
  select ${lit(run)}, r.osm_id, r.name, r.address, r.neighbourhood, r.country, r.location::extensions.geography,
    r.opening_hours, r.website, r.brand, r.brand_wikidata, r.image_url, coalesce(r.osm_features, '{}'),
    coalesce(r.osm_vibes, '{}'), r.opened_on, r.phone, r.reservation
  from jsonb_to_recordset(${jsonb(data)}) as r(osm_id text, name text, address text, neighbourhood text, country text,
    location text, opening_hours text, website text, brand text, brand_wikidata text, image_url text,
    osm_features text[], osm_vibes text[], opened_on date, phone text, reservation text)`;
}
