// Gets the App Store version ready for Apple's review, through the App Store Connect API:
//  * the age rating answers (here rather than in store.config.json, as Apple's questionnaire
//    has questions Expo's metadata push doesn't know yet);
//  * the reviewers' sign-in (review@ratemyguin.com, password from APP_REVIEW_PASSWORD) and notes.
//    Apple only takes these with the App Review contact, which is entered in App Store Connect
//    (so it never appears in this public repository) and read back from there;
//  * the newest processed build of this version, attached to it.
// With --submit it also sends the version for review; Apple's answer lists anything still missing.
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

// Apple's age rating questionnaire. Frequent alcohol references, people's own ratings and a
// social side (profiles, following, a friends feed); 18+, as the app asks for at sign-in.
// (ageRatingOverride, the old 17+ setting, can't be sent alongside ageRatingOverrideV2.)
export const AGE_RATING = {
  'alcoholTobaccoOrDrugUseOrReferences': 'FREQUENT_OR_INTENSE',
  'contests': 'NONE',
  'gamblingSimulated': 'NONE',
  'gambling': false,
  'horrorOrFearThemes': 'NONE',
  'matureOrSuggestiveThemes': 'NONE',
  'medicalOrTreatmentInformation': 'NONE',
  'profanityOrCrudeHumor': 'NONE',
  'sexualContentGraphicAndNudity': 'NONE',
  'sexualContentOrNudity': 'NONE',
  'violenceCartoonOrFantasy': 'NONE',
  'violenceRealistic': 'NONE',
  'violenceRealisticProlongedGraphicOrSadistic': 'NONE',
  'gunsOrOtherWeapons': 'NONE',
  'unrestrictedWebAccess': false,
  'kidsAgeBand': null,
  'koreaAgeRatingOverride': 'NONE',
  'ageRatingOverrideV2': 'EIGHTEEN_PLUS',
  'userGeneratedContent': true,
  'messagingAndChat': false,
  'advertising': false,
  'lootBox': false,
  'healthOrWellnessTopics': false,
  'parentalControls': false,
  'ageAssurance': false,
  'datingAndRelationships': false,
  'sharedLocation': false, // location only finds pubs and checks a visit; nobody else sees it
  'socialMedia': true, // profiles, following and a friends feed
  // Only "true" with formal age assurance; the app asks for a date of birth (18+), which isn't.
  'socialMediaAgeRestricted': false
};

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


let ready = true; // false while anything is missing, so --submit won't send it

// 1. The age rating, on the app info that's being edited.
const infos = await api('GET', `/v1/apps/${appId}/appInfos`);
const info = infos.data.find((i) => EDITABLE.includes(i.attributes.appStoreState ?? i.attributes.state)) ?? infos.data[0];
const declaration = await api('GET', `/v1/appInfos/${info.id}/ageRatingDeclaration`);
try {
  await api('PATCH', `/v1/ageRatingDeclarations/${declaration.data.id}`, { type: 'ageRatingDeclarations', id: declaration.data.id, attributes: AGE_RATING });
  console.log('Age rating set');
} catch (err) {
  // Apple adds questions now and then: show what it has, to add the new ones to AGE_RATING.
  ready = false;
  console.log(`Apple's age rating attributes: ${JSON.stringify(declaration.data.attributes)}`);
  console.warn(`::warning::The age rating wasn't set. ${err.message.replace(/\n/g, ' ')}`);
}

// 2. The reviewers' sign-in and notes. Apple takes them only with the App Review contact.
const CONTACT = ['contactFirstName', 'contactLastName', 'contactEmail', 'contactPhone'];
const detail = await api('GET', `/v1/appStoreVersions/${current.id}/appStoreReviewDetail`).catch(() => ({ data: null }));
const contact = Object.fromEntries(CONTACT.map((k) => [k, detail.data?.attributes?.[k]]));
if (CONTACT.some((k) => !contact[k])) {
  ready = false;
  console.warn("::warning::Add your name, email and phone under App Review Information in App Store Connect, then run this again: Apple only takes the reviewers' sign-in with them.");
} else {
  const attributes = { ...contact, demoAccountRequired: true, notes: REVIEW_NOTES };
  if (reviewPassword) Object.assign(attributes, { demoAccountName: 'review@ratemyguin.com', demoAccountPassword: reviewPassword });
  else console.warn('::warning::No APP_REVIEW_PASSWORD secret, so the reviewers sign-in was not set');
  await api('PATCH', `/v1/appStoreReviewDetails/${detail.data.id}`, { type: 'appStoreReviewDetails', id: detail.data.id, attributes });
  console.log('Reviewers sign-in and notes set');
}

// 3. The newest processed build of this version.
const builds = await api('GET', `/v1/builds?filter[app]=${appId}&filter[preReleaseVersion.version]=${encodeURIComponent(current.attributes.versionString)}&filter[processingState]=VALID&sort=-uploadedDate&limit=1`);
const build = builds.data[0];
if (build) {
  await api('PATCH', `/v1/appStoreVersions/${current.id}/relationships/build`, { type: 'builds', id: build.id });
  console.log(`Build ${build.attributes.version} attached`);
} else {
  ready = false;
  console.warn(`::warning::No processed ${current.attributes.versionString} build yet, so none is attached. Build the app, wait for TestFlight, then run this again.`);
}

// 4. Send it for review.
if (submit) {
  if (!ready) throw new Error('Not submitted: see the warnings above.');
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
