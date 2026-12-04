// Gets the App Store version ready for Apple's review, through the App Store Connect API:
//  * the reviewers' sign-in (review@ratemyguin.com, password from APP_REVIEW_PASSWORD) and notes;
//  * the newest processed build of this version, attached to it.
// With --submit it also sends the version for review; Apple's answer lists anything still missing.
// The contact name, phone and email for App Review are left to App Store Connect, so they never
// appear in this public repository.
//
//   EXPO_ASC_API_KEY_PATH=… EXPO_ASC_KEY_ID=… EXPO_ASC_ISSUER_ID=… ASC_APP_ID=… APP_REVIEW_PASSWORD=…
//     node scripts/app-review.mjs [--submit]
import { Buffer } from 'node:buffer';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const keyPath = process.env.EXPO_ASC_API_KEY_PATH;
const keyId = process.env.EXPO_ASC_KEY_ID;
const issuer = process.env.EXPO_ASC_ISSUER_ID;
const appId = process.env.ASC_APP_ID;
const reviewPassword = process.env.APP_REVIEW_PASSWORD;
for (const [name, v] of Object.entries({ EXPO_ASC_API_KEY_PATH: keyPath, EXPO_ASC_KEY_ID: keyId, EXPO_ASC_ISSUER_ID: issuer, ASC_APP_ID: appId })) {
  if (!v) throw new Error(`Set ${name}`);
}
const submit = process.argv.includes('--submit');
const version = JSON.parse(readFileSync(new URL('../store.config.json', import.meta.url), 'utf8')).apple.version;

export const REVIEW_NOTES = `ratemyGuin lists the pubs of London and Dublin and lets adults rate the pint they were served.

Signing in: tap Me, then Sign in, then "Sign in with a password", and use the demo account above. Everyone else signs in with a code we email them. If asked for a date of birth, any date over 18 works: the app is for adults only.

Most of the app works without signing in: browse pubs on Discover or the map, open a pub, and see offers near you. Rating a pint needs an account. A rating counts as a verified visit only when the phone is at the pub; anywhere else it still posts, marked unverified.

Location is used only while the app is open, to show nearby pubs and to check that a rating was made at the pub. Notifications are optional (Me, Weekly digest).

User content: each rating on a pub page has "Report or block", to report it or block its author. Reports are emailed to us every morning, and a note or photo reported as offensive by two people is hidden at once until we have looked at it. Accounts can be deleted in the app (Me, Delete my account).`;

const b64url = (b) => Buffer.from(b).toString('base64url');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: issuer, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' }));
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey(readFileSync(keyPath, 'utf8')), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64url(sig)}`;
}

async function api(method, path, data) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
    body: data ? JSON.stringify({ data }) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const why = (json.errors ?? []).map((e) => `${e.title}: ${e.detail}`).join('\n  ') || text.slice(0, 500);
    throw new Error(`App Store Connect ${method} ${path.split('?')[0]} failed (${res.status}):\n  ${why}`);
  }
  return json;
}

// The version waiting to be submitted (Expo's metadata push makes it if there isn't one).
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'];
const versions = await api('GET', `/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS&limit=20`);
const current = versions.data.find((v) => EDITABLE.includes(v.attributes.appVersionState ?? v.attributes.appStoreState));
if (!current) throw new Error(`No App Store version is open for editing. Run the listing upload first. Versions: ${versions.data.map((v) => `${v.attributes.versionString} ${v.attributes.appStoreState}`).join(', ')}`);
console.log(`Version ${current.attributes.versionString} (${current.attributes.appStoreState})`);
if (current.attributes.versionString !== version) console.warn(`::warning::store.config.json says ${version}, App Store Connect has ${current.attributes.versionString}`);

// 1. The reviewers' sign-in and notes.
const attributes = { demoAccountRequired: true, notes: REVIEW_NOTES };
if (reviewPassword) Object.assign(attributes, { demoAccountName: 'review@ratemyguin.com', demoAccountPassword: reviewPassword });
else console.warn('::warning::No APP_REVIEW_PASSWORD secret, so the reviewers sign-in was not set');
const detail = await api('GET', `/v1/appStoreVersions/${current.id}/appStoreReviewDetail`).catch(() => ({ data: null }));
if (detail.data) {
  await api('PATCH', `/v1/appStoreReviewDetails/${detail.data.id}`, { type: 'appStoreReviewDetails', id: detail.data.id, attributes });
} else {
  const { demoAccountRequired, ...create } = attributes; // can't be set when creating
  const made = await api('POST', '/v1/appStoreReviewDetails', {
    type: 'appStoreReviewDetails',
    attributes: create,
    relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: current.id } } },
  });
  await api('PATCH', `/v1/appStoreReviewDetails/${made.data.id}`, { type: 'appStoreReviewDetails', id: made.data.id, attributes: { demoAccountRequired } });
}
console.log('Reviewers sign-in and notes set');

// 2. The newest processed build of this version.
const builds = await api('GET', `/v1/builds?filter[app]=${appId}&filter[preReleaseVersion.version]=${encodeURIComponent(current.attributes.versionString)}&filter[processingState]=VALID&sort=-uploadedDate&limit=1`);
const build = builds.data[0];
if (build) {
  await api('PATCH', `/v1/appStoreVersions/${current.id}/relationships/build`, { type: 'builds', id: build.id });
  console.log(`Build ${build.attributes.version} attached`);
} else {
  console.warn(`::warning::No processed ${current.attributes.versionString} build yet, so none is attached. Build the app, wait for TestFlight, then run this again.`);
}

// 3. Send it for review.
if (submit) {
  if (!build) throw new Error('Not submitted: there is no build to send.');
  const sub = await api('POST', '/v1/reviewSubmissions', {
    type: 'reviewSubmissions',
    attributes: { platform: 'IOS' },
    relationships: { app: { data: { type: 'apps', id: appId } } },
  });
  await api('POST', '/v1/reviewSubmissionItems', {
    type: 'reviewSubmissionItems',
    relationships: {
      reviewSubmission: { data: { type: 'reviewSubmissions', id: sub.data.id } },
      appStoreVersion: { data: { type: 'appStoreVersions', id: current.id } },
    },
  });
  await api('PATCH', `/v1/reviewSubmissions/${sub.data.id}`, { type: 'reviewSubmissions', id: sub.data.id, attributes: { submitted: true } });
  console.log(`Version ${current.attributes.versionString} sent to Apple for review`);
}
