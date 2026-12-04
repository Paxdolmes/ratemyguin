// Each morning, the ratings people reported in the last day, emailed to us so they're looked at
// promptly (Apple asks this of apps with user content). Notes and photos reported as offensive
// by two people are already hidden; the email says which, and how to take a rating down.
// Run by quality-alerts.yml. Needs SUPABASE_ACCESS_TOKEN, PROJECT_REF and RESEND_API_KEY;
// MODERATION_EMAIL (default hello@ratemyguin.com) is where it goes.
import { query } from './lib/db.mjs';
import { reportEmail } from './lib/moderation.mjs';

const to = process.env.MODERATION_EMAIL || 'hello@ratemyguin.com';
const from = process.env.EMAIL_FROM || 'alerts@mail.ratemyguin.com';
if (!process.env.RESEND_API_KEY) {
  console.log('No RESEND_API_KEY secret, so no email.');
  process.exit(0);
}
const rows = await query('select * from private.recent_reports()');
const mail = reportEmail(rows, process.env.GITHUB_REPOSITORY);
if (!mail) {
  console.log('No reports in the last day.');
  process.exit(0);
}
const res = await fetch('https://api.resend.com/emails', {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
  body: JSON.stringify({ from: `ratemyGuin <${from}>`, to: [to], subject: mail.subject, html: mail.html }),
});
if (!res.ok) throw new Error(`Couldn't send the reports email (${res.status}): ${(await res.text()).slice(0, 300)}`);
console.log(`${mail.subject}: emailed to ${to}`);
