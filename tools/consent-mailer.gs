// COPY of the live Apps Script "PS consent mailer" (company Gmail, script.google.com), version 3,
// Dec 29, 2026 (parent accounts step 2). Editing this file changes nothing: change the script in
// the Apps Script editor (and deploy a new version if doGet changes), then update this copy.
// The live script has the real /exec address in WEB_APP_URL; its manifest is at the end.

// Pitch Sequencer — parent consent mailer (parent accounts step 2, Dec 29, 2026; version 3).
// Runs in the company Gmail (the Firebase project's Owner). Design: parent-accounts-design.md.
// runConsentMailer: every 5 minutes; sends email 1 to new pending accounts and deletes pending
//   accounts older than 14 days.
// doGet: the confirmation page that the link in email 1 opens.

const PROJECT_ID = 'riplethreat-pitch-sequencer';
const FS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
  '/databases/(default)/documents';
const APP_URL = 'https://3riple-threat-analytics-training.github.io/pitch-sequencer/';
const SENDER_NAME = 'Pitch Sequencer';
const PENDING_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
// The confirmation page's address (Deploy → Manage deployments → Web app URL, ending in /exec).
// Written here because the script reads a test address (/dev) for itself when run from the editor.
const WEB_APP_URL = 'PASTE-EXEC-URL-HERE';

// ── Firestore helpers (Google's web API, with this account's own sign-in) ──
function fsFetch_(method, url, payload) {
  const opt = {
    method: method,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
    contentType: 'application/json'
  };
  if (payload) opt.payload = JSON.stringify(payload);
  const res = UrlFetchApp.fetch(url, opt);
  return { code: res.getResponseCode(), body: res.getContentText() };
}
function toFs_(v) {
  if (typeof v === 'number') return { integerValue: String(Math.round(v)) };
  if (v === null) return { nullValue: null };
  return { stringValue: String(v) };
}
function fromFs_(fields) {
  const out = {};
  Object.keys(fields || {}).forEach(function (k) {
    const f = fields[k];
    if ('integerValue' in f) out[k] = Number(f.integerValue);
    else if ('doubleValue' in f) out[k] = Number(f.doubleValue);
    else if ('stringValue' in f) out[k] = f.stringValue;
    else if ('booleanValue' in f) out[k] = f.booleanValue;
    else out[k] = null;
  });
  return out;
}
// Returns the document's fields, or null if it doesn't exist. Throws on any other error.
function fsGet_(path) {
  const r = fsFetch_('get', FS + '/' + path);
  if (r.code === 404) return null;
  if (r.code !== 200) {
    throw new Error('GET ' + path + ' → ' + r.code + ' ' + r.body.slice(0, 300));
  }
  return fromFs_(JSON.parse(r.body).fields);
}
// Writes only the given fields (others in the document are kept).
function fsPatch_(path, data) {
  const fields = {};
  const mask = [];
  Object.keys(data).forEach(function (k) {
    fields[k] = toFs_(data[k]);
    mask.push('updateMask.fieldPaths=' + encodeURIComponent(k));
  });
  const r = fsFetch_('patch', FS + '/' + path + '?' + mask.join('&'), { fields: fields });
  if (r.code !== 200) {
    throw new Error('PATCH ' + path + ' → ' + r.code + ' ' + r.body.slice(0, 300));
  }
}
function fsDelete_(path) {
  const r = fsFetch_('delete', FS + '/' + path);
  if (r.code !== 200 && r.code !== 404) {
    throw new Error('DELETE ' + path + ' → ' + r.code + ' ' + r.body.slice(0, 300));
  }
}
// All consent records with status 'pending' (users/<account>/data/consent), across accounts.
function pendingConsents_() {
  const q = { structuredQuery: {
    from: [{ collectionId: 'data', allDescendants: true }],
    where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL',
      value: { stringValue: 'pending' } } }
  } };
  const r = fsFetch_('post', FS + ':runQuery', q);
  if (r.code !== 200) throw new Error('Query → ' + r.code + ' ' + r.body.slice(0, 600));
  const out = [];
  JSON.parse(r.body).forEach(function (row) {
    if (!row.document) return;
    const m = row.document.name.match(/\/documents\/users\/([^/]+)\/data\/consent$/);
    if (m) out.push({ uid: m[1], data: fromFs_(row.document.fields) });
  });
  return out;
}

// ── Every 5 minutes ──
function runConsentMailer() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const now = Date.now();
    const list = pendingConsents_();
    let sent = 0, removed = 0, waiting = 0;
    list.forEach(function (p) {
      if (now - (p.data.createdAt || 0) > PENDING_DAYS * DAY_MS) {
        removePending_(p.uid);
        removed++;
        return;
      }
      const adm = fsGet_('consentAdmin/' + p.uid);
      if (adm && adm.email1At) { waiting++; return; }
      if (!p.data.email || MailApp.getRemainingDailyQuota() < 1) return;
      const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
      fsPatch_('consentAdmin/' + p.uid, { token: token, email: p.data.email, email1At: 0 });
      try {
        sendEmail1_(p.data.email, p.uid, token);
      } catch (err) {
        fsDelete_('consentAdmin/' + p.uid); // try again next run
        throw err;
      }
      fsPatch_('consentAdmin/' + p.uid, { email1At: now });
      sent++;
    });
    removed += removeOrphans_(now);
    Logger.log('Pending: ' + list.length + ' | email 1 sent: ' + sent + ' | waiting: ' + waiting +
      ' | removed after ' + PENDING_DAYS + ' days: ' + removed +
      ' | email quota left: ' + MailApp.getRemainingDailyQuota());
  } finally {
    lock.releaseLock();
  }
}

// Deletes an account that never confirmed: its consent record, its admin entry and its sign-in.
function removePending_(uid) {
  fsDelete_('users/' + uid + '/data/consent');
  fsDelete_('consentAdmin/' + uid);
  const r = deleteSignIn_(uid);
  Logger.log('Removed pending account ' + uid.slice(0, 6) + '… (sign-in delete: HTTP ' + r.code +
    (r.code === 200 ? '' : ' ' + r.body.slice(0, 300)) + ')');
}
// Deletes a Firebase sign-in. The x-goog-user-project header bills the call to the Firebase
// project (where Google's sign-in API is on), not to the script's own hidden project (Dec 29).
function deleteSignIn_(uid) {
  const res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/projects/' +
    PROJECT_ID + '/accounts:delete', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'x-goog-user-project': PROJECT_ID },
    payload: JSON.stringify({ localId: uid })
  });
  return { code: res.getResponseCode(), body: res.getContentText() };
}

// Admin entries whose account was deleted with "Start over" before confirming: removed after
// 14 days (they still hold the email address). Entries of confirmed accounts are kept as the
// consent record.
function removeOrphans_(now) {
  const r = fsFetch_('get', FS + '/consentAdmin?pageSize=300');
  if (r.code !== 200) {
    throw new Error('List consentAdmin → ' + r.code + ' ' + r.body.slice(0, 300));
  }
  let n = 0;
  (JSON.parse(r.body).documents || []).forEach(function (d) {
    const uid = d.name.split('/').pop();
    const a = fromFs_(d.fields);
    if (a.grantedAt || now - (a.email1At || 0) <= PENDING_DAYS * DAY_MS) return;
    if (fsGet_('users/' + uid + '/data/consent')) return;
    fsDelete_('consentAdmin/' + uid);
    n++;
  });
  return n;
}

// ── The confirmation page (web app) ──
function doGet(e) {
  const p = (e && e.parameter) || {};
  const uid = String(p.u || '').replace(/[^A-Za-z0-9]/g, '');
  const token = String(p.t || '').replace(/[^A-Za-z0-9]/g, '');
  if (!uid || !token) return page_('This link is not complete.', LINK_HELP);
  const adm = fsGet_('consentAdmin/' + uid);
  const c = fsGet_('users/' + uid + '/data/consent');
  if (c && c.status === 'granted') {
    return page_('Already confirmed.', 'Go back to Pitch Sequencer and tap Check again.');
  }
  if (!adm || !adm.token || adm.token !== token || !c || c.status !== 'pending') {
    return page_('This link is no longer valid.', LINK_HELP);
  }
  if (p.ok !== '1') {
    const url = WEB_APP_URL + '?u=' + uid + '&t=' + token + '&ok=1';
    return page_('Confirm your Pitch Sequencer account',
      'Tap Confirm to give permission for ' + esc_(adm.email) + ' as described in the parent ' +
      'notice we emailed you.', url);
  }
  const now = Date.now();
  fsPatch_('users/' + uid + '/data/consent', { status: 'granted', grantedAt: now });
  fsPatch_('consentAdmin/' + uid, { token: '', grantedAt: now });
  try {
    sendEmail2_(adm.email);
    fsPatch_('consentAdmin/' + uid, { email2At: Date.now() });
  } catch (err) {
    Logger.log('Email 2 failed for ' + uid.slice(0, 6) + '…: ' + err);
  }
  return page_('Confirmed. Thank you!',
    'Go back to Pitch Sequencer and tap <b>I\'ve confirmed — check again</b>.');
}
const LINK_HELP = 'If you signed up in the last 14 days, open Pitch Sequencer and sign in; ' +
  'if you need a new link, use "Wrong email? Start over" and sign up again.';
function esc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function page_(title, text, confirmUrl) {
  const btn = confirmUrl ? '<p><a href="' + confirmUrl + '" target="_top" style="display:' +
    'inline-block;padding:12px 28px;background:#06b6d4;color:#fff;border-radius:6px;' +
    'text-decoration:none;font-weight:bold;letter-spacing:1px;">CONFIRM</a></p>' : '';
  const html = '<div style="font-family:Arial,sans-serif;max-width:480px;margin:32px auto;' +
    'padding:0 16px;color:#111;line-height:1.5;"><h2 style="color:#0e7490;">' + title + '</h2>' +
    '<p>' + text + '</p>' + btn + '</div>';
  return HtmlService.createHtmlOutput(html).setTitle('Pitch Sequencer')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ── The emails ──
const NOTICE = [
  'Pitch Sequencer is a pitching game for young players, made by 3riplethreat Analytics and ' +
    'Sports Training. Before your player\'s games are saved to an account, we need your ' +
    'permission.',
  'WHAT WE COLLECT',
  '- Your email address, to run the account and contact you.',
  '- Your player\'s profile: a name or nickname, throwing hand, age group, top fastball speed ' +
    'and pitch types.',
  '- Game records: each pitch, its location, the count and the result; game plans; the pitcher ' +
    'card and homework.',
  '- What the app learns about your player\'s pitching habits.',
  'HOW WE USE IT',
  '- To run the game, save progress and show it on your other devices.',
  '- To let the practice batter and the reports learn your player\'s habits.',
  'WHO WE SHARE IT WITH',
  '- No one. We don\'t sell it, and there are no ads. Google Firebase stores it for us as our ' +
    'service provider.',
  'HOW LONG WE KEEP IT',
  '- While the account is in use. We delete it when you ask, or after 24 months without a sign-in.',
  'YOUR CHOICES',
  '- You can see, download or delete your player\'s data, and withdraw permission, at any time ' +
    'in Settings > Parent controls, or by replying to this email.',
  '- If you don\'t confirm, nothing is saved to the account, and the games stay on the device ' +
    'only.',
  'Tip: use a nickname instead of your child\'s full name.'
];
function sendEmail1_(to, uid, token) {
  const url = WEB_APP_URL + '?u=' + uid + '&t=' + token;
  const intro = 'Someone (we hope you) created a Pitch Sequencer parent account with this email ' +
    'address. To confirm that you are the player\'s parent or guardian and agree to the notice ' +
    'below, open this link and tap Confirm:';
  const after = 'If you did not sign up, ignore this email: without confirmation, the account ' +
    'and this email address are deleted after ' + PENDING_DAYS + ' days.';
  const body = intro + '\n\n' + url + '\n\n' + 'PARENT NOTICE\n\n' + NOTICE.join('\n') + '\n\n' +
    after + '\n\n— Pitch Sequencer\n' + APP_URL;
  const htmlBody = '<p>' + intro + '</p><p><a href="' + url + '">Open the confirmation page</a>' +
    '</p><p><b>PARENT NOTICE</b></p>' + NOTICE.map(function (l) {
      return /^[A-Z ]+$/.test(l) ? '<p style="margin:12px 0 2px;"><b>' + l + '</b></p>' :
        '<p style="margin:2px 0;">' + esc_(l) + '</p>';
    }).join('') + '<p>' + after + '</p><p>— Pitch Sequencer<br>' + APP_URL + '</p>';
  MailApp.sendEmail({ to: to, subject: 'Please confirm your Pitch Sequencer parent account',
    body: body, htmlBody: htmlBody, name: SENDER_NAME });
}
function sendEmail2_(to) {
  const lines = [
    'Thank you. Your Pitch Sequencer parent account (' + to + ') is confirmed, and your ' +
      'player\'s games can now be saved to it.',
    'What we keep: your email address; your player\'s profile, game records, plans, pitcher card ' +
      'and homework; and what the app learns about your player\'s pitching habits. We share it ' +
      'with no one.',
    'You can see, download or delete this data, or withdraw your permission (which deletes the ' +
      'account and its data), at any time in Settings > Parent controls, or by replying to this ' +
      'email.'
  ];
  MailApp.sendEmail({ to: to, subject: 'Your Pitch Sequencer parent account is confirmed',
    body: lines.join('\n\n') + '\n\n— Pitch Sequencer\n' + APP_URL,
    htmlBody: lines.map(function (l) { return '<p>' + esc_(l) + '</p>'; }).join('') +
      '<p>— Pitch Sequencer<br>' + APP_URL + '</p>',
    name: SENDER_NAME });
}

// ── Test helper (run by hand): lists pending records without sending anything ──
function testListPending() {
  pendingConsents_().forEach(function (p) {
    const days = ((Date.now() - (p.data.createdAt || 0)) / DAY_MS).toFixed(1);
    Logger.log(p.uid.slice(0, 6) + '… pending ' + days + ' days');
  });
  Logger.log('Done.');
}

// ── Test helper (run by hand): deletes one sign-in by its User UID (Authentication → Users)
function testDeleteSignIn() {
  const uid = 'PASTE-PS3-UID-HERE';
  const r = deleteSignIn_(uid);
  Logger.log('Sign-in delete for ' + uid.slice(0, 6) + '…: HTTP ' + r.code + ' ' +
    r.body.slice(0, 300));
}

/* Manifest (appsscript.json) of the live script:
{
  "timeZone": "America/Los_Angeles",
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "webapp": {
    "executeAs": "USER_DEPLOYING",
    "access": "ANYONE_ANONYMOUS"
  },
  "oauthScopes": [
    "https://www.googleapis.com/auth/datastore",
    "https://www.googleapis.com/auth/identitytoolkit",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.send_mail",
    "https://www.googleapis.com/auth/userinfo.email"
  ]
}
*/
