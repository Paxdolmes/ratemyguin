// Runs SQL on the live database through the Supabase Management API, for the jobs in
// supabase/seed. Needs SUPABASE_ACCESS_TOKEN and PROJECT_REF.

/** A SQL string literal, or null. Quotes are doubled, so any text is safe to embed. */
export const lit = (v) => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

/** A value as a jsonb literal. */
export const jsonb = (v) => `${lit(JSON.stringify(v))}::jsonb`;

export async function query(sql, { tries = 4 } = {}) {
  const { SUPABASE_ACCESS_TOKEN: token, PROJECT_REF: ref } = process.env;
  if (!token || !ref) throw new Error('Set SUPABASE_ACCESS_TOKEN and PROJECT_REF');
  let last;
  // SUPABASE_API_URL only changes for testing the jobs against a local database.
  const api = process.env.SUPABASE_API_URL ?? 'https://api.supabase.com';
  for (let attempt = 1; attempt <= tries; attempt++) {
    const r = await fetch(`${api}/v1/projects/${ref}/database/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: sql }),
    });
    const text = await r.text();
    if (r.ok) return JSON.parse(text);
    last = `Supabase ${r.status}: ${text.slice(0, 600)}`;
    // Busy or rate limited: wait and try again. Anything else is a real error.
    if (r.status !== 429 && r.status < 500) break;
    await new Promise((ok) => setTimeout(ok, 3000 * attempt));
  }
  throw new Error(last);
}
