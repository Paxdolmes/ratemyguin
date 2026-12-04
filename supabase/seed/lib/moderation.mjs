// The morning email of reported ratings (report-alerts.mjs), tested in moderation.test.mjs.
// Everything people wrote is escaped, so a note can't change the email.

const REASONS = {
  offensive: 'Offensive',
  photo: 'The photo',
  fake: 'Fake',
  not_there: "Wasn't at the pub",
  staff: 'Written by the pub',
  other: 'Something else',
};

export const escape = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The email for the last day's reports: { subject, html }, or null if there were none. */
export function reportEmail(rows, repo = 'Paxdolmes/ratemyguin') {
  if (!rows.length) return null;
  // One block per rating, however many people reported it.
  const byRating = new Map();
  for (const r of rows) byRating.set(r.rating_id, [...(byRating.get(r.rating_id) ?? []), r]);
  const blocks = [...byRating.values()].map((reports) => {
    const r = reports[reports.length - 1];
    const status = r.removed
      ? 'Already removed.'
      : r.note_hidden || r.photo_hidden
        ? `Hidden until you look: ${[r.note_hidden && 'the note', r.photo_hidden && 'the photo'].filter(Boolean).join(' and ')}.`
        : 'Still showing.';
    const why = reports
      .map((x) => `<li>${escape(REASONS[x.reason] ?? x.reason)}${x.detail ? `: “${escape(x.detail)}”` : ''}</li>`)
      .join('');
    return `<div style="border-top:1px solid #ddd;padding:12px 0">
<p><b><a href="https://ratemyguin.com/pub/?id=${escape(r.pub_id)}">${escape(r.pub_name)}</a></b>. Reported ${r.reports} time${r.reports === 1 ? '' : 's'} in all. ${status}</p>
<ul>${why}</ul>
${r.note ? `<p>The note: <i>“${escape(r.note)}”</i></p>` : '<p>No note.</p>'}${r.has_photo ? '<p>It has a photo.</p>' : ''}
<p style="color:#776">Rating ${escape(r.rating_id)}</p></div>`;
  });
  const n = byRating.size;
  return {
    subject: `${n} reported rating${n === 1 ? '' : 's'} to look at`,
    html: `<div style="font-family:Georgia,serif;color:#17110D">
<h2>${n === 1 ? 'A rating was' : `${n} ratings were`} reported in the last day</h2>
${blocks.join('\n')}
<p>To take one down, or to show a hidden note or photo again: on GitHub, open <a href="https://github.com/${repo}/actions/workflows/moderate.yml">Actions, Remove a rating</a>, click Run workflow and paste the rating's number.</p>
<p style="color:#776">ratemyGuin. Apple asks that reports are looked at promptly.</p></div>`,
  };
}
