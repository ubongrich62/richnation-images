// Login (Firebase Authentication — email + password only) and calls to the portal API.
import { CONFIG } from './config.js';
import { isOffline, requestStarted } from './netstatus.js';
import { h, modal, toast } from './ui.js';
import { seenVersion } from './update.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
// Local test mode (own computer only): Firebase not set up yet, or address ends with ?dev=1.
export const DEV_MODE = isLocal && (CONFIG.FIREBASE.apiKey.startsWith('REPLACE') || new URLSearchParams(location.search).has('dev'));

let fbAuth = null;
let fb = null;

// Which login the person chose on the login page: 'staff' or 'admin' (Management).
// The server refuses a staff account on the Management login and a Management account on the Staff login.
// Staff and Management have separate sites: /manage/ is Management, everything else is Staff.
export const getPortal = () => (location.pathname.startsWith('/manage') ? 'admin' : 'staff');
export const otherSite = () => (getPortal() === 'admin' ? '/staff/' : '/manage/');
// 12-hour pass given after a correct authenticator code (Management only).
// Each app keeps its own, so a person can be signed in to the Staff app and the Management app on one phone.
const MFA_KEY = () => (getPortal() === 'admin' ? 'rng-mfa-manage' : 'rng-mfa');
export const setMfaToken = (t) => (t ? localStorage.setItem(MFA_KEY(), t) : localStorage.removeItem(MFA_KEY()));

export async function initAuth(onChange) {
  if (DEV_MODE) {
    const email = sessionStorage.getItem('rng-dev-email');
    onChange(email ? { email, emailVerified: true, dev: true } : null);
    return;
  }
  const [{ initializeApp }, auth] = await Promise.all([import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js')]);
  fb = auth;
  // The Staff app and the Management app each keep their own sign-in, so both can stay signed in on one phone
  // (for example the owner's staff account in the Staff app and the Management account in the Management app).
  const app = getPortal() === 'admin' ? initializeApp(CONFIG.FIREBASE, 'rng-manage') : initializeApp(CONFIG.FIREBASE);
  fbAuth = auth.getAuth(app);
  await auth.setPersistence(fbAuth, auth.browserLocalPersistence);
  auth.onAuthStateChanged(fbAuth, (user) => onChange(user));
}

const AUTH_ERRORS = {
  'auth/invalid-credential': 'Email or password is wrong.',
  'auth/wrong-password': 'Email or password is wrong.',
  'auth/user-not-found': 'Email or password is wrong.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/too-many-requests': 'Too many attempts. Your login is paused for a few minutes for security. Try again later or reset your password.',
  'auth/email-already-in-use': 'This email already has an account. Please log in, or use "Forgot password".',
  'auth/weak-password': 'Password is too weak. Use at least 10 characters with letters and numbers.',
  'auth/network-request-failed': 'No internet connection. Please check your network.',
  'auth/user-disabled': 'This account has been disabled. Contact HR.',
  'auth/requires-recent-login': 'Please log in again to do this.',
};
export const authError = (e) => AUTH_ERRORS[e?.code] || e?.message || 'Something went wrong.';

// The password just typed is kept in memory only until the portal has saved its protected copy
// (company policy: Management can view staff portal passwords). It is never written to the browser's storage.
let pendingPassword = null;
export const takePendingPassword = () => { const p = pendingPassword; pendingPassword = null; return p; };
export async function syncPassword() {
  const p = takePendingPassword();
  if (p) await api('POST', '/api/me/password-sync', { password: p }, { gate: false }).catch(() => {});
}

export async function login(email, password) {
  pendingPassword = password;
  sessionStorage.setItem('rng-welcome', '1');
  if (DEV_MODE) { sessionStorage.setItem('rng-dev-email', email.toLowerCase()); location.reload(); return; }
  try { await fb.signInWithEmailAndPassword(fbAuth, email, password); }
  catch (e) {
    // Tell the portal about a wrong password: after 3, the authenticator code is needed to sign in.
    if (['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials', 'auth/too-many-requests'].includes(e?.code)) {
      fetch(CONFIG.API_BASE + '/api/auth/failed', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }), credentials: 'omit' }).catch(() => {});
    }
    throw e;
  }
}

// A random id for this phone or computer. A new device needs the authenticator code once.
export function deviceId() {
  let d = localStorage.getItem('rng-device');
  if (!d || !/^[A-Za-z0-9_-]{20,64}$/.test(d)) {
    const b = crypto.getRandomValues(new Uint8Array(24));
    d = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem('rng-device', d);
  }
  return d;
}

// Ask for the 6-digit PIN (or to set one). Resolves to the PIN, or null if cancelled.
function pinBox(title, message, { confirm = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const field = (label) => h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', pattern: '[0-9]*', class: 'pin-input', 'aria-label': label, placeholder: '••••••' });
    const a = field('PIN'), b = confirm ? field('Type the PIN again') : null;
    const err = h('p', { class: 'small', style: { color: 'var(--red)', minHeight: '1.2em' } });
    const finish = (v) => { if (!done) { done = true; m.close(); resolve(v); } };
    const submit = (e) => {
      e?.preventDefault();
      if (!/^\d{6}$/.test(a.value)) { err.textContent = 'Enter 6 digits.'; return; }
      if (b && a.value !== b.value) { err.textContent = 'The two PINs are different.'; return; }
      finish(a.value);
    };
    const m = modal(title, h('form', { class: 'pin-form', onsubmit: submit },
      h('p', null, message), a, b ? h('label', { class: 'small muted' }, 'Type it again') : null, b, err,
      h('div', { class: 'actions', style: { justifyContent: 'flex-end' } },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => finish(null) }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn' }, confirm ? 'Save PIN' : 'Continue'))),
    { onClose: () => { if (!done) { done = true; resolve(null); } } });
    setTimeout(() => a.focus(), 50);
  });
}
export const askPin = pinBox;

export function strongPassword(p) {
  return typeof p === 'string' && p.length >= 10 && /[a-zA-Z]/.test(p) && /\d/.test(p);
}

// Activate an invited account: create the Firebase login and send the verification email.
export async function activate(email, password) {
  if (DEV_MODE) return login(email, password);
  const cred = await fb.createUserWithEmailAndPassword(fbAuth, email, password);
  await fb.sendEmailVerification(cred.user);
}

export const resendVerification = () => fbAuth?.currentUser && fb.sendEmailVerification(fbAuth.currentUser);
export const resetPassword = (email) => (DEV_MODE ? Promise.resolve() : fb.sendPasswordResetEmail(fbAuth, email));
export const reloadUser = async () => { await fbAuth?.currentUser?.reload(); return fbAuth?.currentUser; };

let beforeLogout = async () => {};
export const setBeforeLogout = (fn) => (beforeLogout = fn);

export async function logout(reload = true) {
  pendingPassword = null;
  await beforeLogout().catch(() => {});
  stopLive();
  setMfaToken(null);
  if (reload) clearDrafts();
  if (!reload) { if (DEV_MODE) sessionStorage.removeItem('rng-dev-email'); else await fb?.signOut(fbAuth); return; }
  if (DEV_MODE) { sessionStorage.removeItem('rng-dev-email'); location.hash = '#/'; location.reload(); return; }
  await fb.signOut(fbAuth);
  location.hash = '#/';
}

export async function changePassword(current, next) {
  if (DEV_MODE) { pendingPassword = next; return; }
  const u = fbAuth.currentUser;
  await fb.reauthenticateWithCredential(u, fb.EmailAuthProvider.credential(u.email, current));
  await fb.updatePassword(u, next);
  await u.getIdToken(true);
  pendingPassword = next;
}

// Asks for the password again (step-up security) before money actions and similar.
function reauthPrompt() {
  return new Promise((resolve) => {
    if (DEV_MODE) return resolve(true);
    let done = false;
    const input = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Your password' });
    const err = h('div', { class: 'alert danger hidden' });
    const m = modal('Confirm it’s you', h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const u = fbAuth.currentUser;
          await fb.reauthenticateWithCredential(u, fb.EmailAuthProvider.credential(u.email, input.value));
          await u.getIdToken(true);
          done = true; m.close(); resolve(true);
        } catch (ex) { err.textContent = authError(ex); err.classList.remove('hidden'); }
      },
    },
      h('p', { class: 'muted' }, 'For your security, please enter your password to continue.'),
      err,
      h('label', { class: 'field' }, h('span', null, 'Password'), input),
      h('div', { class: 'actions', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn', type: 'submit' }, 'Confirm'))),
    { onClose: () => !done && resolve(false) });
  });
}

async function token(force = false) {
  if (DEV_MODE) return 'dev:' + sessionStorage.getItem('rng-dev-email');
  const u = fbAuth?.currentUser;
  if (!u) throw new Error('Not logged in');
  return u.getIdToken(force);
}

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

// Called when the server needs something first: the policy, a new password, or the authenticator code.
let onGate = () => {};
export const setGateHandler = (fn) => (onGate = fn);
const GATES = ['policy_required', 'password_change_required', 'mfa_required', 'mfa_setup_required', 'profile_required', 'guarantor_locked'];

export async function api(method, path, body, { retry = true, raw = false, gate = true, pin = null, pinTries = 0 } = {}) {
  const headers = { authorization: 'Bearer ' + (await token()), 'x-portal': getPortal(), 'x-device': deviceId() };
  const mfa = localStorage.getItem(MFA_KEY());
  if (mfa) headers['x-mfa'] = mfa;
  if (pin) headers['x-pin'] = pin;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  // No internet: do not send anything (so money actions and messages are never sent twice or lost).
  if (method !== 'GET' && isOffline()) {
    throw new ApiError('You’re offline. Wait for your network to come back, then try again.', 0, 'network');
  }
  let res;
  const done = requestStarted();
  try {
    res = await fetch(CONFIG.API_BASE + path, { method, headers, body: payload, credentials: 'omit' });
  } catch {
    done(false);
    throw new ApiError(navigator.onLine === false ? 'You’re offline. Please check your data or Wi-Fi.' : 'No internet connection. Please try again.', 0, 'network');
  }
  done(true);
  seenVersion(res.headers.get('x-app-version'));
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  // Not used for a while on this device: the server wants the password again.
  if (data.code === 'session_idle') {
    sessionStorage.setItem('rng-logout-msg', data.error || 'Please log in again.');
    await logout();
    throw new ApiError(data.error || 'Please log in again.', 401, 'cancelled');
  }
  // Money actions need the 6-digit PIN: ask, then send the same request again with it.
  if (data.code === 'pin_setup_required' && pinTries < 4) {
    const p = await pinBox('Set your PIN', 'Choose a 6-digit PIN. You will enter it before withdrawals and other money actions. Do not share it with anyone, including management.', { confirm: true });
    if (!p) throw new ApiError('Cancelled.', 428, 'cancelled');
    try { await api('PUT', '/api/me/pin', { pin: p }, { gate }); } catch (e) { toast(e.message, 'error', 6000); return api(method, path, body, { retry, gate, pinTries: pinTries + 1 }); }
    toast('PIN saved.', 'success');
    return api(method, path, body, { retry, gate, pin: p, pinTries: pinTries + 1 });
  }
  if ((data.code === 'pin_required' || data.code === 'pin_wrong') && pinTries < 4) {
    const p = await pinBox('Enter your PIN', data.code === 'pin_wrong' ? data.error : 'Enter your 6-digit PIN to continue.');
    if (!p) throw new ApiError('Cancelled.', 428, 'cancelled');
    return api(method, path, body, { retry, gate, pin: p, pinTries: pinTries + 1 });
  }
  if (res.status === 401 && data.code === 'reauth_required' && retry) {
    if (await reauthPrompt()) return api(method, path, body, { retry: false, gate, pin });
    throw new ApiError('Cancelled.', 401, 'cancelled');
  }
  if (GATES.includes(data.code)) {
    if (data.code === 'mfa_required' || data.code === 'mfa_setup_required') setMfaToken(null);
    if (gate) onGate(data.code, data.error);
    throw new ApiError(data.error || 'Please continue.', res.status, data.code);
  }
  if (res.status === 401 && retry) {
    await token(true).catch(() => {});
    return api(method, path, body, { retry: false, gate, pin });
  }
  throw new ApiError(data.error || 'Something went wrong.', res.status, data.code);
}

export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const put = (p, b = {}) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);

// Wrap an action: show errors as a toast, success message optional.
export async function act(fn, success) {
  try {
    const r = await fn();
    if (success) toast(success, 'success');
    return r ?? true;
  } catch (e) {
    if (e.code !== 'cancelled') toast(e.message || String(e), 'error', 6000);
    return null;
  }
}

// ---------- files ----------
async function compressImage(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return file;
  const scale = Math.min(1, 1600 / img.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  // Re-encoding to WebP also removes hidden photo data (like GPS location).
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.82));
  if (!blob) return file;
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.webp', { type: 'image/webp' });
}

export async function uploadFile(file, purpose, extra = {}) {
  // Designs are uploaded exactly as made (no shrinking), up to 25 MB.
  if (purpose === 'design' && file.size > 25 * 1024 * 1024) throw new ApiError('Design file is too large (max 25 MB). Export it as a JPG or a smaller PDF.', 400);
  if (file.size > 25 * 1024 * 1024) throw new ApiError('File is too large (max 10 MB).', 400);
  const f = purpose === 'design' ? file : await compressImage(file);
  if (purpose !== 'design' && f.size > 10 * 1024 * 1024) throw new ApiError('File is too large (max 10 MB).', 400);
  const fd = new FormData();
  fd.append('file', f);
  fd.append('purpose', purpose);
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  const r = await api('POST', '/api/files', fd);
  return r.file;
}

export function pickFile(accept = '.pdf,.doc,.docx,.xlsx,.pptx,image/*') {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept, style: { display: 'none' } });
    i.addEventListener('change', () => { resolve(i.files[0] || null); i.remove(); });
    document.body.append(i);
    i.click();
  });
}

// Choose several files at once (chat: up to 10).
export function pickFiles(accept = '.pdf,.doc,.docx,.xlsx,.pptx,image/*') {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept, multiple: true, style: { display: 'none' } });
    i.addEventListener('change', () => { resolve([...i.files]); i.remove(); });
    document.body.append(i);
    i.click();
  });
}

// Unsent chat messages (drafts) stay on this phone until they are sent or the person logs out.
export function clearDrafts() {
  try { Object.keys(localStorage).filter((k) => k.startsWith('rng-draft:')).forEach((k) => localStorage.removeItem(k)); } catch {}
}

export async function openFile(id) {
  const r = await act(() => get(`/api/files/${id}/link`));
  if (r) window.open(CONFIG.API_BASE + r.url, '_blank', 'noopener');
}

// Downloads a file the server makes (such as a payslip PDF) with the person's login.
export async function download(path, filename) {
  const res = await api('GET', path, undefined, { raw: true });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new ApiError(j.error || 'Could not download the file.', res.status, j.code); }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function fileUrl(id) {
  const r = await get(`/api/files/${id}/link`);
  return CONFIG.API_BASE + r.url;
}

// ---------- live connection (chat + notifications) ----------
let ws = null;
let wsTimer = null;
const listeners = new Set();
export const onLive = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

let liveStopped = false;
export function stopLive() { liveStopped = true; clearInterval(wsTimer); ws?.close(); ws = null; }

export async function connectLive() {
  if (liveStopped || (ws && ws.readyState <= 1)) return;
  try {
    const { ticket } = await post('/api/chat/ticket');
    const base = CONFIG.API_BASE ? new URL(CONFIG.API_BASE) : location;
    const proto = base.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${base.host}/api/chat/ws?ticket=${encodeURIComponent(ticket)}`);
    ws.onmessage = (e) => { try { const d = JSON.parse(e.data); listeners.forEach((fn) => fn(d)); } catch {} };
    ws.onclose = () => { clearInterval(wsTimer); if (!liveStopped) setTimeout(connectLive, 5000); };
    clearInterval(wsTimer);
    wsTimer = setInterval(() => ws?.readyState === 1 && ws.send('ping'), 30000);
  } catch {
    if (!liveStopped) setTimeout(connectLive, 15000);
  }
}
