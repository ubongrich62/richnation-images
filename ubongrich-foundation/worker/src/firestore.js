// Cloud Firestore REST client for Cloudflare Workers (service-account auth). No secrets are stored in Firestore.
const enc = new TextEncoder();
const b64u = (x) => btoa(String.fromCharCode(...(typeof x === 'string' ? enc.encode(x) : new Uint8Array(x)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export class FsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

let tok = { v: null, exp: 0 };
export async function token(env) {
  if (tok.v && Date.now() < tok.exp - 60000) return tok.v;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/userinfo.email', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const raw = atob(sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''));
  const der = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head + '.' + body));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + body + '.' + b64u(sig) }) });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error('Firebase authentication failed');
  tok = { v: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000 };
  return tok.v;
}

export function toVal(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toVal) } };
  return { mapValue: { fields: toFields(v) } };
}
export const toFields = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toVal(v)]));
export function fromVal(x) {
  if ('stringValue' in x) return x.stringValue;
  if ('integerValue' in x) return Number(x.integerValue);
  if ('doubleValue' in x) return x.doubleValue;
  if ('booleanValue' in x) return x.booleanValue;
  if ('timestampValue' in x) return x.timestampValue;
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(fromVal);
  if ('mapValue' in x) return fromFields(x.mapValue.fields || {});
  return null;
}
export const fromFields = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromVal(v)]));

const root = (env) => `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents`;
async function call(env, method, url, body) {
  const r = await fetch(url, { method, headers: { authorization: 'Bearer ' + (await token(env)), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 404) return null;
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* not json */ }
  if (!r.ok) {
    const st = j && j.error && j.error.status;
    if (r.status === 409 || st === 'ALREADY_EXISTS') throw new FsError('exists', 'exists');
    if (st === 'FAILED_PRECONDITION' || r.status === 412) throw new FsError('conflict', 'conflict');
    throw new FsError('http', 'Firestore ' + r.status + ' ' + ((j && j.error && j.error.message) || '').slice(0, 200));
  }
  return j;
}
const parse = (d) => (d ? { data: fromFields(d.fields || {}), updateTime: d.updateTime, id: d.name.split('/').pop() } : null);
export const getDoc = async (env, path) => parse(await call(env, 'GET', `${root(env)}/${path}`));
export const createDoc = async (env, col, id, data) => parse(await call(env, 'POST', `${root(env)}/${col}?documentId=${encodeURIComponent(id)}`, { fields: toFields(data) }));
export async function patchDoc(env, path, data, updateTime) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  const q = keys.map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&') + (updateTime ? '&currentDocument.updateTime=' + encodeURIComponent(updateTime) : '');
  const r = await call(env, 'PATCH', `${root(env)}/${path}?${q}`, { fields: toFields(data) });
  if (r === null) throw new FsError('conflict', 'missing');
  return parse(r);
}

// Atomic counters (increment transforms) and optional field sets in one write. Creates the document if missing.
export async function commitIncrements(env, path, { set, incr }) {
  const name = `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
  const sets = set || {};
  const w = { update: { name, fields: toFields(sets) }, updateMask: { fieldPaths: Object.keys(sets) } };
  w.updateTransforms = Object.entries(incr || {}).filter(([, v]) => v).map(([k, v]) => ({ fieldPath: k, increment: { integerValue: String(Math.round(v)) } }));
  await call(env, 'POST', `${root(env)}:commit`, { writes: [w] });
}
export async function deleteDoc(env, path) { await call(env, 'DELETE', `${root(env)}/${path}`); }
export async function listDocs(env, col, pageToken) {
  const j = await call(env, 'GET', `${root(env)}/${col}?pageSize=300${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
  return j ? { docs: (j.documents || []).map((d) => parse(d)), next: j.nextPageToken || null } : { docs: [], next: null };
}

// List up to n documents where one field equals a value (a single small query).
export async function listWhere(env, col, field, value, n = 50) {
  const j = await call(env, 'POST', `${root(env)}:runQuery`, { structuredQuery: { from: [{ collectionId: col }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: toVal(value) } }, limit: n } });
  return Array.isArray(j) ? j.filter((x) => x && x.document).map((x) => parse(x.document)) : [];
}

// Count documents where one field equals a value (aggregation query: about one read per 1000 documents).
export async function countWhere(env, col, field, value) {
  const j = await call(env, 'POST', `${root(env)}:runAggregationQuery`, { structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: col }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: toVal(value) } } }, aggregations: [{ alias: 'n', count: {} }] } });
  const r = Array.isArray(j) ? j.find((x) => x && x.result) : null;
  if (!r) throw new Error('count failed');
  return Number(r.result.aggregateFields.n.integerValue || 0);
}
