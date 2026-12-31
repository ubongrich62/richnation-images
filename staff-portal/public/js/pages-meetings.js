// Video meetings: the list, booking a meeting (Management), attendance, and the video room.
// The room sends this phone's camera and microphone to Cloudflare's video service and receives everyone else's.
// Every step goes through the portal's server first, which checks the person is invited and in the meeting.
import { h, modal, toast, initials, confirmBox, pageHead } from './ui.js';
import { icon } from './icons.js';
import { get, post, act, fileUrl, onLive } from './api.js';
import { state } from './app.js';

const go = (hash) => (location.hash = hash);
const toDate = (s) => new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
const lagosTime = (s, opts = {}) => toDate(s).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...opts });
const WHO = { all: 'Everyone', department: 'Department', staff: 'Chosen staff' };
const whoLabel = (m) => (m.audience === 'department' ? m.department_name || 'Department' : m.audience === 'staff' && Number(m.invited) === 1 ? 'One-on-one' : WHO[m.audience]);

function statusChip(m) {
  if (m.status === 'live') return h('span', { class: 'mt-chip live' }, h('i', { class: 'live-dot' }), 'Live now');
  if (m.status === 'cancelled') return h('span', { class: 'mt-chip off' }, 'Cancelled');
  if (m.status === 'ended') return h('span', { class: 'mt-chip done' }, 'Ended');
  if (toDate(m.starts_at) < Date.now() - 30 * 60000) return h('span', { class: 'mt-chip off' }, 'Did not start');
  return h('span', { class: 'mt-chip soon' }, 'Booked');
}

function actionsFor(m, canHost, ready, after) {
  const acts = [];
  if (m.status === 'live') acts.push(h('a', { class: 'btn shine', href: `#/meetings/${m.id}/room` }, icon('video'), 'Join meeting'));
  if (canHost && m.status === 'scheduled') {
    acts.push(h('button', { class: 'btn', disabled: !ready, title: ready ? '' : 'Video meetings are still being set up', onclick: async () => {
      const r = await act(() => post(`/api/admin/meetings/${m.id}/start`));
      if (r) go(`#/meetings/${m.id}/room`);
    } }, icon('video'), 'Start meeting'));
    acts.push(h('button', { class: 'btn secondary', onclick: async () => {
      if (!(await confirmBox('Cancel this meeting?', `Everyone invited to "${m.title}" will be told it will not hold.`, { okText: 'Cancel meeting', danger: true }))) return;
      const r = await act(() => post(`/api/admin/meetings/${m.id}/cancel`));
      if (r) { toast('Meeting cancelled. Everyone invited was told.', 'success'); after(); }
    } }, icon('x'), 'Cancel'));
  }
  if (canHost && (m.status === 'live' || m.status === 'ended')) acts.push(h('button', { class: 'btn secondary', onclick: () => attendanceModal(m.id) }, icon('users'), 'Attendance'));
  return acts;
}

function meetingCard(m, canHost, ready, after) {
  return h('article', { class: 'card meeting' + (m.status === 'live' ? ' is-live' : '') },
    h('div', { class: 'mt-top' }, statusChip(m), h('span', { class: 'muted small' }, whoLabel(m))),
    h('a', { class: 'mt-title', href: `#/meetings/${m.id}` }, m.title),
    h('div', { class: 'mt-when' }, icon('calendar'), `${lagosTime(m.starts_at)} · ${m.duration_min} min`),
    h('div', { class: 'muted small' }, `Hosted by ${m.host_name}`, canHost ? ` · ${m.invited} invited` : '', m.status === 'live' && m.in_room ? ` · ${m.in_room} in the meeting now` : '', m.status === 'ended' && canHost ? ` · ${m.attended} of ${m.invited} came` : ''),
    h('div', { class: 'actions' }, actionsFor(m, canHost, ready, after)));
}

async function meetingsPage() {
  const r = await get('/api/meetings');
  const now = Date.now();
  const live = r.items.filter((m) => m.status === 'live');
  const upcoming = r.items.filter((m) => m.status === 'scheduled' && toDate(m.starts_at) >= now - 30 * 60000).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = r.items.filter((m) => !live.includes(m) && !upcoming.includes(m));
  const again = () => go('#/meetings?t=' + Date.now());
  const sec = (title, list, empty) => h('section', { class: 'mt-sec' }, h('h2', null, title),
    list.length ? h('div', { class: 'mt-grid' }, list.map((m) => meetingCard(m, r.can_host, r.video_ready, again))) : h('p', { class: 'muted' }, empty));
  return h('div', null,
    pageHead('Meetings', r.can_host ? h('button', { class: 'btn shine', onclick: () => bookModal(again) }, icon('plus'), 'Book a meeting') : null),
    r.can_host && !r.video_ready ? h('div', { class: 'alert info' }, icon('clock'), ' Video meetings are almost ready. You can book meetings now; "Start meeting" works as soon as the video service is switched on.') : null,
    live.length ? sec('Live now', live, '') : null,
    sec('Coming up', upcoming, r.can_host ? 'No meetings booked. Press "Book a meeting" to invite staff.' : 'No meetings coming up. You will get a notification when you are invited.'),
    past.length ? sec('Earlier', past, '') : null);
}

async function meetingPage({ params }) {
  const r = await get(`/api/meetings/${params.id}`);
  const m = r.meeting;
  return h('div', null,
    pageHead(m.title, h('a', { class: 'btn secondary', href: '#/meetings' }, icon('back'), 'All meetings')),
    h('section', { class: 'card meeting big' + (m.status === 'live' ? ' is-live' : '') },
      h('div', { class: 'mt-top' }, statusChip(m)),
      h('div', { class: 'mt-when' }, icon('calendar'), `${lagosTime(m.starts_at)} (Nigeria time) · ${m.duration_min} minutes`),
      h('div', { class: 'muted' }, `Hosted by ${m.host_name}`, r.can_host ? ` · ${r.invited} invited (${whoLabel({ ...m, invited: r.invited })})` : ''),
      m.agenda ? h('div', { class: 'mt-agenda' }, h('strong', null, 'Agenda'), h('p', null, m.agenda)) : null,
      m.status === 'scheduled' && !r.can_host ? h('p', { class: 'muted small' }, 'You will get a reminder 10 minutes before, and a notification with a "Join" button the moment the host starts the meeting.') : null,
      h('div', { class: 'actions' }, actionsFor({ ...m, invited: r.invited }, r.can_host, r.video_ready, () => go(`#/meetings/${m.id}?t=${Date.now()}`)))));
}

// ---------- booking ----------
async function bookModal(done) {
  const [deps, dir] = await Promise.all([get('/api/departments'), get('/api/directory')]);
  const title = h('input', { maxlength: 120, placeholder: 'For example: General staff meeting', required: true });
  const agenda = h('textarea', { rows: 3, maxlength: 3000, placeholder: 'What will be discussed (optional)' });
  const nextHour = new Date(Date.now() + 3600000 + 3600000); // Lagos is UTC+1
  nextHour.setUTCMinutes(0, 0, 0);
  const when = h('input', { type: 'datetime-local', value: nextHour.toISOString().slice(0, 16), required: true });
  const length = h('select', null, [30, 45, 60, 90, 120, 180].map((n) => h('option', { value: n, selected: n === 60 }, n < 60 ? `${n} minutes` : n === 60 ? '1 hour' : `${n / 60} hours`)));
  const audience = h('select', null, h('option', { value: 'all' }, 'Everyone (all staff)'), h('option', { value: 'department' }, 'One department'), h('option', { value: 'one' }, 'One-on-one (one staff member)'), h('option', { value: 'staff' }, 'Chosen staff (several people)'));
  const dept = h('select', null, (deps.items || deps.departments || []).map((x) => h('option', { value: x.id }, x.name)));
  const deptField = h('label', { class: 'field hidden' }, h('span', null, 'Department'), dept);
  const picked = new Set();
  const search = h('input', { type: 'search', placeholder: 'Search staff…' });
  const people = h('div', { class: 'pick-list' });
  const count = h('span', { class: 'small muted' }, '0 chosen');
  const me = state.me.user.id;
  const drawPeople = () => {
    const q = search.value.trim().toLowerCase();
    people.replaceChildren(...dir.items.filter((s) => s.id !== me && (!q || `${s.full_name} ${s.department_name || ''}`.toLowerCase().includes(q))).map((s) => {
      const cb = h('input', { type: 'checkbox', checked: picked.has(s.id), onchange: () => { cb.checked ? picked.add(s.id) : picked.delete(s.id); count.textContent = `${picked.size} chosen`; } });
      return h('label', { class: 'check' }, cb, h('span', null, s.full_name, h('span', { class: 'small muted' }, s.department_name ? ` · ${s.department_name}` : '')));
    }));
  };
  search.addEventListener('input', drawPeople);
  drawPeople();
  const staffField = h('div', { class: 'field hidden' }, h('span', null, 'Choose staff ', count), search, people);
  const one = h('select', null, h('option', { value: '' }, 'Choose a staff member…'), dir.items.filter((s) => s.id !== me).map((s) => h('option', { value: s.id }, s.full_name + (s.department_name ? ` · ${s.department_name}` : ''))));
  const oneField = h('label', { class: 'field hidden' }, h('span', null, 'Meet with'), one);
  audience.addEventListener('change', () => { deptField.classList.toggle('hidden', audience.value !== 'department'); oneField.classList.toggle('hidden', audience.value !== 'one'); staffField.classList.toggle('hidden', audience.value !== 'staff'); });
  const btn = h('button', { class: 'btn shine', type: 'submit' }, icon('send'), 'Book and invite');
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    if (title.value.trim().length < 3) return toast('Please give the meeting a title (at least 3 characters).', 'error');
    if (audience.value === 'staff' && !picked.size) return toast('Choose at least one staff member.', 'error');
    if (audience.value === 'one' && !one.value) return toast('Choose the staff member to meet with.', 'error');
    btn.disabled = true;
    const r = await act(() => post('/api/admin/meetings', { title: title.value, agenda: agenda.value, starts_at: when.value, duration_min: Number(length.value), audience: audience.value === 'one' ? 'staff' : audience.value, department_id: audience.value === 'department' ? Number(dept.value) : null, staff_ids: audience.value === 'one' ? [Number(one.value)] : [...picked] }));
    btn.disabled = false;
    if (!r) return;
    m.close();
    toast(`Meeting booked. ${r.invited} ${r.invited === 1 ? 'person was' : 'people were'} invited and notified.`, 'success', 6000);
    done();
  } },
    h('label', { class: 'field' }, h('span', null, 'Title'), title),
    h('div', { class: 'grid grid-2' }, h('label', { class: 'field' }, h('span', null, 'Date and time (Nigeria time)'), when), h('label', { class: 'field' }, h('span', null, 'How long'), length)),
    h('label', { class: 'field' }, h('span', null, 'Who is invited'), audience), deptField, oneField, staffField,
    h('label', { class: 'field' }, h('span', null, 'Agenda'), agenda),
    h('p', { class: 'muted small' }, 'Everyone invited gets a notification now, a reminder 10 minutes before, and a "Join" alert the moment you start the meeting.'),
    h('div', { class: 'actions' }, btn));
  const m = modal('Book a meeting', f);
  setTimeout(() => title.focus(), 100);
}

async function attendanceModal(id) {
  const r = await act(() => get(`/api/admin/meetings/${id}/attendance`));
  if (!r) return;
  modal(`Attendance: ${r.meeting.title}`, h('div', null,
    h('p', null, h('strong', null, `${r.came} of ${r.invited} invited came`), ` · ${r.missed} missed`),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table att-table' },
      h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Joined'), h('th', null, 'Stayed'))),
      h('tbody', null, r.items.map((x) => h('tr', null,
        h('td', null, x.full_name, x.was_invited ? null : h('span', { class: 'small muted' }, ' (host)'), x.department_name ? h('div', { class: 'small muted' }, x.department_name) : null),
        h('td', null, x.first_joined ? lagosTime(x.first_joined, { weekday: undefined, day: undefined, month: undefined }) : h('span', { class: 'mt-chip miss' }, 'Missed')),
        h('td', null, x.first_joined ? `${Math.max(1, x.minutes || 0)} min` : '—', x.removed ? h('div', null, h('span', { class: 'mt-chip off' }, 'Removed')) : null))))))), { wide: true });
}

// ---------- the video room ----------
let activeRoom = null;

async function roomPage({ params }) {
  const id = Number(params.id);
  const info = await get(`/api/meetings/${id}`);
  const m = info.meeting;
  if (m.status !== 'live') {
    return h('div', null, pageHead(m.title, h('a', { class: 'btn secondary', href: '#/meetings' }, icon('back'), 'All meetings')),
      h('div', { class: 'card empty' }, m.status === 'scheduled' ? 'This meeting has not started yet. You will get a notification the moment it starts.' : 'This meeting is over.'));
  }
  activeRoom?.leave(false);
  return lobby(id, m, info.can_host);
}

// Before joining: see yourself, choose microphone and camera on or off, then press Join (needed for sound to play).
function lobby(id, m, host) {
  let stream = null, mic = true, cam = true;
  const video = h('video', { autoplay: true, playsinline: true, muted: true, class: 'lb-video' });
  const avatarEl = h('div', { class: 'lb-avatar' }, initials(state.me.user.full_name));
  const note = h('p', { class: 'muted small' }, 'Getting your camera and microphone ready…');
  const micBtn = h('button', { type: 'button', class: 'rc-btn', 'aria-label': 'Microphone' });
  const camBtn = h('button', { type: 'button', class: 'rc-btn', 'aria-label': 'Camera' });
  const paint = () => {
    micBtn.replaceChildren(icon(mic ? 'mic' : 'micoff')); micBtn.classList.toggle('off', !mic); micBtn.title = mic ? 'Microphone on' : 'Microphone off';
    camBtn.replaceChildren(icon(cam ? 'video' : 'videooff')); camBtn.classList.toggle('off', !cam); camBtn.title = cam ? 'Camera on' : 'Camera off';
    const v = stream?.getVideoTracks()[0];
    if (v) v.enabled = cam;
    const a = stream?.getAudioTracks()[0];
    if (a) a.enabled = mic;
    video.classList.toggle('hidden', !(cam && v));
    avatarEl.classList.toggle('hidden', !!(cam && v));
  };
  micBtn.onclick = () => { if (!stream?.getAudioTracks().length) return toast('No microphone is available. Allow the microphone for this app in your phone settings.'); mic = !mic; paint(); };
  camBtn.onclick = () => { if (!stream?.getVideoTracks().length) return toast('No camera is available. Allow the camera for this app in your phone settings.'); cam = !cam; paint(); };
  (async () => {
    stream = await getMedia();
    if (stream) video.srcObject = stream;
    const hasA = !!stream?.getAudioTracks().length, hasV = !!stream?.getVideoTracks().length;
    if (!hasA) mic = false;
    if (!hasV) cam = false;
    note.textContent = hasA && hasV ? 'This is how you will appear.' : hasA ? 'No camera: you will join with sound only.' : hasV ? 'No microphone: others will not hear you.' : 'Camera and microphone are blocked or missing. You can still join to watch and listen. To allow them, open your phone settings for this app.';
    paint();
  })();
  const joinBtn = h('button', { class: 'btn shine big-join', onclick: async () => {
    joinBtn.disabled = true; joinBtn.textContent = 'Joining…';
    try {
      const room = new Room(id, m.title, host, stream, { mic, cam });
      await room.start();
    } catch (e) {
      joinBtn.disabled = false; joinBtn.replaceChildren(icon('video'), 'Join now');
      toast(e.message || 'Could not join the meeting. Please try again.', 'error', 6000);
    }
  } }, icon('video'), 'Join now');
  window.addEventListener('hashchange', function stop() { if (!activeRoom) stream?.getTracks().forEach((t) => t.stop()); window.removeEventListener('hashchange', stop); });
  return h('div', { class: 'lobby' },
    pageHead(m.title, h('a', { class: 'btn secondary', href: '#/meetings' }, icon('back'), 'Back')),
    h('div', { class: 'card lb-card' },
      h('div', { class: 'lb-stage' }, video, avatarEl),
      note,
      h('div', { class: 'lb-controls' }, micBtn, camBtn),
      joinBtn,
      h('p', { class: 'muted small' }, `Hosted by ${m.host_name}. Keep this screen open during the meeting.`)));
}

async function getMedia() {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const video = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15, max: 20 }, facingMode: 'user' };
  for (const c of [{ audio, video }, { audio }, { video }]) {
    try { return await navigator.mediaDevices.getUserMedia(c); } catch { /* try with less */ }
  }
  return null;
}

const MAX_VIDEOS = 8; // on a phone, receive video from 8 people at a time (everyone's sound is always received)

class Room {
  constructor(id, title, host, stream, { mic, cam }) {
    Object.assign(this, { id, title, host, stream, mic, cam, hand: false });
    this.pulled = new Map();   // "session:name" -> { mid }
    this.midKey = new Map();   // mid -> "session:name"
    this.pending = new Set();
    this.people = [];
    this.tiles = new Map();    // session -> tile
    this.audios = new Map();   // session -> <audio>
    this.videos = new Map();   // session -> their camera, as received
    this.lock = Promise.resolve();
    this.muteSeq = 0;
    this.screen = null;
    this.startedAt = Date.now();
  }
  queue(fn) { const p = this.lock.then(fn, fn); this.lock = p.catch(() => {}); return p; }

  async start() {
    const j = await post(`/api/meetings/${this.id}/join`);
    this.session = j.session_id;
    this.muteSeq = j.mute_seq || 0;
    this.pc = new RTCPeerConnection({ iceServers: j.ice_servers, bundlePolicy: 'max-bundle' });
    this.pc.ontrack = (e) => this.gotTrack(e);
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      this.netEl?.classList.toggle('hidden', s === 'connected' || s === 'new' || s === 'connecting');
      if (s === 'failed') this.reconnect();
    };
    this.build();
    activeRoom = this;
    const local = [];
    const a = this.stream?.getAudioTracks()[0], v = this.stream?.getVideoTracks()[0];
    if (a) { a.enabled = this.mic; local.push({ t: this.pc.addTransceiver(a, { direction: 'sendonly' }), name: 'audio' }); }
    if (v) { v.enabled = this.cam; local.push({ t: this.pc.addTransceiver(v, { direction: 'sendonly', sendEncodings: [{ maxBitrate: 350000 }] }), name: 'video' }); }
    try {
      if (local.length) await this.queue(() => this.publish(local));
    } catch (e) {
      this.leave(true, false, true);
      throw new Error('Could not connect your camera and microphone to the meeting. Check your internet and try again.');
    }
    this.onLiveOff = onLive((d) => { if (d.type === 'meeting' && d.meeting_id === this.id) { if (d.what === 'removed') this.kicked(); else if (d.what === 'ended') this.over(); else this.tick(); } });
    this.timer = setInterval(() => this.tick(), 3000);
    this.clock = setInterval(() => { const s = Math.floor((Date.now() - this.startedAt) / 1000); this.clockEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
    this.onHash = () => { if (!location.hash.startsWith(`#/meetings/${this.id}/room`)) this.leave(false); };
    window.addEventListener('hashchange', this.onHash);
    this.onHide = () => navigator.sendBeacon?.(`/api/meetings/${this.id}/leave`);
    try { this.wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
    await this.tick();
  }

  async waitIce() {
    if (this.pc.iceGatheringState === 'complete') return;
    await new Promise((res) => { const t = setTimeout(res, 1500); this.pc.addEventListener('icegatheringstatechange', () => { if (this.pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); });
  }
  async publish(list) {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await this.waitIce();
    const r = await post(`/api/meetings/${this.id}/publish`, { sdp: this.pc.localDescription.sdp, tracks: list.map((x) => ({ mid: x.t.mid, name: x.name })) });
    await this.pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
  }
  async pull(list) {
    list.forEach((x) => this.pending.add(`${x.session_id}:${x.name}`));
    try {
      const r = await post(`/api/meetings/${this.id}/pull`, { tracks: list });
      for (const t of r.tracks || []) {
        if (t.errorCode || !t.mid) continue;
        const key = `${t.sessionId}:${t.trackName}`;
        this.pulled.set(key, { mid: t.mid });
        this.midKey.set(t.mid, key);
      }
      if (r.renegotiate && r.sdp) {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: r.sdp });
        const ans = await this.pc.createAnswer();
        await this.pc.setLocalDescription(ans);
        await post(`/api/meetings/${this.id}/renegotiate`, { sdp: ans.sdp });
      }
    } finally {
      list.forEach((x) => this.pending.delete(`${x.session_id}:${x.name}`));
    }
  }
  async drop(keys) {
    const mids = keys.map((k) => this.pulled.get(k)?.mid).filter(Boolean);
    keys.forEach((k) => { const p = this.pulled.get(k); if (p) this.midKey.delete(p.mid); this.pulled.delete(k); });
    if (mids.length) await post(`/api/meetings/${this.id}/close`, { mids }).catch(() => {});
  }

  gotTrack(e) {
    const key = this.midKey.get(e.transceiver.mid);
    if (!key) return;
    const [session, name] = key.split(':');
    const ms = new MediaStream([e.track]);
    if (name === 'audio') {
      let a = this.audios.get(session);
      if (!a) { a = h('audio', { autoplay: true }); this.audioBox.append(a); this.audios.set(session, a); }
      a.srcObject = ms;
      a.play().catch(() => this.needTap());
    } else {
      if (name === 'screen') { this.screenStream = { session, ms }; this.layout(); return; }
      this.videos.set(session, ms);
      const tile = this.tiles.get(session);
      if (tile) { tile.video.srcObject = ms; tile.video.play().catch(() => {}); this.paintTile(tile); }
    }
  }
  needTap() {
    if (this.tapEl) return;
    this.tapEl = h('button', { class: 'rm-tap', onclick: () => { this.audios.forEach((a) => a.play().catch(() => {})); this.tapEl.remove(); this.tapEl = null; } }, icon('mic'), 'Tap here to hear the meeting');
    this.el.append(this.tapEl);
  }

  // Every few seconds (and at once when something changes): who is here, and keep my connections in step.
  async tick() {
    if (this.closed || this.ticking) return;
    this.ticking = true;
    try {
      localStorage.setItem('rng-last-active', String(Date.now())); // being in a meeting counts as using the portal
      const s = await post(`/api/meetings/${this.id}/state`, { mic: this.mic, cam: this.cam, hand: this.hand });
      if (s.removed) return this.kicked();
      if (s.gone) return this.over();
      if (s.mute_seq > this.muteSeq) {
        this.muteSeq = s.mute_seq;
        if (!this.host && this.mic) { this.setMic(false); toast('The host muted everyone. Tap the microphone to speak.', 'info', 6000); }
      }
      this.people = s.people;
      await this.queue(() => this.sync());
      this.render();
    } catch (e) {
      if (/over|not in this meeting/i.test(e.message || '')) this.over();
    } finally { this.ticking = false; }
  }
  async sync() {
    const others = this.people.filter((p) => p.session_id !== this.session);
    const here = new Set(others.map((p) => p.session_id));
    const videoFor = new Set(others.slice(0, MAX_VIDEOS).map((p) => p.session_id));
    const want = [];
    for (const p of others) {
      for (const name of p.tracks) {
        if (name === 'video' && !videoFor.has(p.session_id)) continue;
        const key = `${p.session_id}:${name}`;
        if (!this.pulled.has(key) && !this.pending.has(key)) want.push({ session_id: p.session_id, name });
      }
    }
    // Stop receiving from people who left, stopped sharing, or moved out of the 8 videos.
    const stale = [...this.pulled.keys()].filter((k) => {
      const [sid, name] = k.split(':');
      const p = others.find((x) => x.session_id === sid);
      return !here.has(sid) || !p.tracks.includes(name) || (name === 'video' && !videoFor.has(sid));
    });
    if (stale.length) {
      if (stale.some((k) => this.screenStream && k === `${this.screenStream.session}:screen`)) { this.screenStream = null; this.layoutDirty = true; }
      stale.filter((k) => k.endsWith(':audio')).forEach((k) => { const sid = k.split(':')[0]; this.audios.get(sid)?.remove(); this.audios.delete(sid); });
      stale.filter((k) => k.endsWith(':video')).forEach((k) => { const sid = k.split(':')[0]; this.videos.delete(sid); const t = this.tiles.get(sid); if (t) t.video.srcObject = null; });
      await this.drop(stale);
    }
    if (want.length) await this.pull(want).catch((e) => console.log('pull failed', e?.message));
  }

  // ---------- screen ----------
  build() {
    this.grid = h('div', { class: 'rm-grid' });
    this.stage = h('div', { class: 'rm-stage hidden' });
    this.audioBox = h('div', { class: 'hidden' });
    this.clockEl = h('span', { class: 'rm-clock' }, '0:00');
    this.countEl = h('span', { class: 'rm-count' });
    this.netEl = h('div', { class: 'rm-net hidden' }, 'Connection is weak. Trying to keep you connected…');
    this.micBtn = h('button', { class: 'rc-btn', onclick: () => this.setMic(!this.mic) });
    this.camBtn = h('button', { class: 'rc-btn', onclick: () => this.setCam(!this.cam) });
    this.handBtn = h('button', { class: 'rc-btn', title: 'Raise your hand', 'aria-label': 'Raise your hand', onclick: () => { this.hand = !this.hand; this.paintControls(); this.tick(); } }, icon('hand'));
    const canShare = this.host && !!navigator.mediaDevices?.getDisplayMedia;
    this.shareBtn = canShare ? h('button', { class: 'rc-btn', title: 'Share your screen', 'aria-label': 'Share your screen', onclick: () => (this.screen ? this.stopShare() : this.share()) }, icon('screen')) : null;
    this.peopleBtn = h('button', { class: 'rc-btn', title: 'People', 'aria-label': 'People in the meeting', onclick: () => this.panel.classList.toggle('open') }, icon('users'));
    const leaveBtn = h('button', { class: 'rc-btn leave', title: 'Leave', 'aria-label': 'Leave the meeting', onclick: () => this.leaveAsk() }, icon('hangup'));
    this.panelList = h('div', { class: 'rm-plist' });
    this.panel = h('aside', { class: 'rm-panel' },
      h('div', { class: 'rm-phead' }, h('strong', null, 'People'), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => this.panel.classList.remove('open') }, icon('x'))),
      this.host ? h('div', { class: 'rm-hostbar' },
        h('button', { class: 'btn sm secondary', onclick: async () => { const r = await act(() => post(`/api/admin/meetings/${this.id}/mute-all`)); if (r) toast('Everyone has been muted. They can unmute themselves to speak.', 'success'); } }, icon('micoff'), 'Mute everyone'),
        h('button', { class: 'btn sm danger', onclick: () => this.endForAll() }, icon('hangup'), 'End for everyone')) : null,
      this.panelList);
    this.el = h('div', { class: 'room', role: 'dialog', 'aria-label': `Meeting: ${this.title}` },
      h('header', { class: 'rm-top' }, h('i', { class: 'live-dot' }), h('strong', { class: 'rm-title' }, this.title), this.clockEl, this.countEl),
      this.netEl, this.stage, this.grid, this.audioBox,
      h('footer', { class: 'rm-bar' }, this.micBtn, this.camBtn, this.handBtn, this.shareBtn, this.peopleBtn, leaveBtn),
      this.panel);
    document.body.append(this.el);
    document.body.classList.add('in-room');
    window.addEventListener('pagehide', (this.onHideRef = () => navigator.sendBeacon?.(`/api/meetings/${this.id}/leave`)));
    this.paintControls();
  }
  paintControls() {
    const hasA = !!this.stream?.getAudioTracks().length, hasV = !!this.stream?.getVideoTracks().length;
    this.micBtn.replaceChildren(icon(this.mic ? 'mic' : 'micoff')); this.micBtn.classList.toggle('off', !this.mic); this.micBtn.disabled = !hasA;
    this.micBtn.title = !hasA ? 'No microphone' : this.mic ? 'Mute' : 'Unmute'; this.micBtn.setAttribute('aria-label', this.micBtn.title);
    this.camBtn.replaceChildren(icon(this.cam ? 'video' : 'videooff')); this.camBtn.classList.toggle('off', !this.cam); this.camBtn.disabled = !hasV;
    this.camBtn.title = !hasV ? 'No camera' : this.cam ? 'Turn camera off' : 'Turn camera on'; this.camBtn.setAttribute('aria-label', this.camBtn.title);
    this.handBtn.classList.toggle('on', this.hand);
    this.shareBtn?.classList.toggle('on', !!this.screen);
  }
  setMic(on) { const a = this.stream?.getAudioTracks()[0]; if (!a) return; this.mic = on; a.enabled = on; this.paintControls(); this.render(); this.tick(); }
  setCam(on) { const v = this.stream?.getVideoTracks()[0]; if (!v) return; this.cam = on; v.enabled = on; this.paintControls(); this.render(); this.tick(); }

  tileFor(p) {
    let t = this.tiles.get(p.session_id);
    if (!t) {
      const video = h('video', { autoplay: true, playsinline: true, muted: true });
      const av = h('div', { class: 'tl-avatar' }, initials(p.name));
      if (p.photo_file_id) fileUrl(p.photo_file_id).then((src) => av.replaceChildren(h('img', { src, alt: '' }))).catch(() => {});
      const label = h('div', { class: 'tl-name' });
      t = { el: h('div', { class: 'tile' }, video, av, label), video, av, label, p };
      if (p.session_id === this.session && this.stream) { video.srcObject = this.stream; t.el.classList.add('me'); }
      else if (this.videos.has(p.session_id)) { video.srcObject = this.videos.get(p.session_id); video.play().catch(() => {}); }
      this.tiles.set(p.session_id, t);
    }
    t.p = p;
    return t;
  }
  paintTile(t) {
    const p = t.p, mine = p.session_id === this.session;
    const camOn = mine ? this.cam && !!this.stream?.getVideoTracks().length : p.cam && p.tracks.includes('video') && !!t.video.srcObject;
    t.video.classList.toggle('hidden', !camOn);
    t.av.classList.toggle('hidden', camOn);
    const micOn = mine ? this.mic : p.mic;
    t.label.replaceChildren(...[micOn ? null : icon('micoff'), (mine ? 'You' : p.name) + (p.host ? ' (host)' : ''), (mine ? this.hand : p.hand) ? icon('hand', 'hand-up') : null].filter(Boolean));
  }
  render() {
    if (this.closed) return;
    const seen = new Set();
    const order = this.people.slice().sort((a, b) => (b.session_id === this.session) - (a.session_id === this.session));
    for (const p of order) {
      const t = this.tileFor(p);
      seen.add(p.session_id);
      this.paintTile(t);
      if (t.el.parentNode !== this.grid) this.grid.append(t.el);
    }
    for (const [sid, t] of this.tiles) if (!seen.has(sid)) { t.el.remove(); this.tiles.delete(sid); }
    const n = this.people.length;
    this.grid.dataset.n = String(Math.min(n, 9));
    this.countEl.replaceChildren(icon('users'), String(n));
    const hands = this.people.filter((p) => p.hand).length;
    this.peopleBtn.dataset.badge = hands ? String(hands) : '';
    this.panelList.replaceChildren(...this.people.map((p) => h('div', { class: 'rm-person' },
      h('span', { class: 'avatar sm' }, initials(p.name)),
      h('span', { class: 'rp-name' }, p.session_id === this.session ? `${p.name} (you)` : p.name, p.host ? h('small', { class: 'muted' }, ' host') : null),
      p.hand ? icon('hand', 'hand-up') : null,
      icon(p.mic ? 'mic' : 'micoff', p.mic ? '' : 'muted-ic'),
      this.host && p.session_id !== this.session && !p.host ? h('button', { class: 'btn sm secondary', onclick: () => this.removePerson(p) }, 'Remove') : null)));
    this.layout();
  }
  layout() {
    const showStage = !!this.screenStream;
    this.stage.classList.toggle('hidden', !showStage);
    this.el.classList.toggle('sharing', showStage);
    if (showStage && this.stage.firstChild?.srcObject !== this.screenStream.ms) {
      const sharer = this.people.find((p) => p.session_id === this.screenStream.session);
      const v = h('video', { autoplay: true, playsinline: true, muted: true });
      v.srcObject = this.screenStream.ms;
      this.stage.replaceChildren(v, h('div', { class: 'tl-name' }, icon('screen'), `${sharer?.name || 'Someone'} is sharing their screen`));
      v.play().catch(() => {});
    }
    if (!showStage) this.stage.replaceChildren();
  }

  async share() {
    let s;
    try { s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 8, max: 15 } }, audio: false }); } catch { return; }
    const track = s.getVideoTracks()[0];
    const t = this.pc.addTransceiver(track, { direction: 'sendonly', sendEncodings: [{ maxBitrate: 900000 }] });
    this.screen = { track, t };
    track.onended = () => this.stopShare();
    try { await this.queue(() => this.publish([{ t, name: 'screen' }])); toast('You are sharing your screen.', 'success'); }
    catch (e) { toast(e.message || 'Could not share your screen.', 'error'); this.stopShare(); }
    this.paintControls();
  }
  async stopShare() {
    if (!this.screen) return;
    const { track, t } = this.screen;
    this.screen = null;
    track.stop();
    await post(`/api/meetings/${this.id}/unpublish`, { names: ['screen'], mids: t.mid ? [t.mid] : [] }).catch(() => {});
    try { await t.sender.replaceTrack(null); } catch { /* fine */ }
    this.paintControls();
  }

  async removePerson(p) {
    if (!(await confirmBox(`Remove ${p.name}?`, 'They will leave the meeting at once and cannot join it again.', { okText: 'Remove', danger: true }))) return;
    const r = await act(() => post(`/api/admin/meetings/${this.id}/remove`, { staff_id: p.staff_id }));
    if (r) { toast(`${p.name} was removed from the meeting.`, 'success'); this.tick(); }
  }
  async endForAll() {
    if (!(await confirmBox('End the meeting for everyone?', 'Everyone will leave the meeting now.', { okText: 'End meeting', danger: true }))) return;
    const r = await act(() => post(`/api/admin/meetings/${this.id}/end`));
    if (r) { this.leave(false, false); toast('The meeting has ended.', 'success'); go(`#/meetings/${this.id}`); }
  }
  async leaveAsk() {
    this.leave(true);
    go(`#/meetings/${this.id}`);
  }
  async reconnect() {
    if (this.closed || this.retrying) return;
    this.retrying = true;
    toast('The connection dropped. Reconnecting…', 'info');
    const { id, title, host, stream, mic, cam } = this;
    this.leave(false, false, true);
    try { const r = new Room(id, title, host, stream, { mic, cam }); await r.start(); }
    catch { toast('Could not reconnect. Check your internet and join again.', 'error', 7000); go(`#/meetings/${id}`); }
  }
  kicked() { if (this.closed) return; this.leave(false, false); toast('The host removed you from the meeting.', 'error', 7000); go(`#/meetings/${this.id}`); }
  over() { if (this.closed) return; this.leave(false, false); toast('The meeting has ended. Thank you for joining.', 'info', 6000); go(`#/meetings/${this.id}`); }

  leave(tell = true, _unused, keepStream = false) {
    if (this.closed) return;
    this.closed = true;
    if (activeRoom === this) activeRoom = null;
    clearInterval(this.timer); clearInterval(this.clock);
    this.onLiveOff?.();
    window.removeEventListener('hashchange', this.onHash);
    window.removeEventListener('pagehide', this.onHideRef);
    if (tell) post(`/api/meetings/${this.id}/leave`).catch(() => {});
    if (this.screen) { this.screen.track.stop(); this.screen = null; }
    if (!keepStream) this.stream?.getTracks().forEach((t) => t.stop());
    try { this.pc?.close(); } catch { /* fine */ }
    this.wake?.release?.().catch(() => {});
    this.el?.remove();
    document.body.classList.remove('in-room');
  }
}

// Shown at the top of every page while a meeting you are invited to is running.
export async function meetingBanner(slot) {
  if (!slot) return;
  const r = await get('/api/meetings/now').catch(() => null);
  if (!r) return false;
  const live = (r?.live || [])[0];
  const next = r?.next;
  const hide = () => { slot.replaceChildren(); slot.classList.add('hidden'); };
  if (activeRoom || location.hash.includes('/room')) return hide();
  if (live) {
    slot.classList.remove('hidden');
    slot.replaceChildren(h('a', { class: 'meet-banner', href: `#/meetings/${live.id}/room` }, h('i', { class: 'live-dot' }), h('span', null, h('strong', null, 'Meeting in progress: '), live.title), h('span', { class: 'mb-join' }, icon('video'), 'Join')));
    return;
  }
  // A meeting booked within the next 12 hours.
  if (next && toDate(next.starts_at) - Date.now() < 12 * 3600000) {
    if (location.hash.startsWith(`#/meetings/${next.id}`)) return hide();
    const t = toDate(next.starts_at).toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' });
    const today = toDate(next.starts_at).toLocaleDateString('en-GB', { timeZone: 'Africa/Lagos' }) === new Date().toLocaleDateString('en-GB', { timeZone: 'Africa/Lagos' });
    slot.classList.remove('hidden');
    slot.replaceChildren(h('a', { class: 'meet-banner soon', href: `#/meetings/${next.id}` }, icon('calendar'), h('span', null, h('strong', null, `Meeting ${today ? 'today' : 'tomorrow'} at ${t}: `), next.title), h('span', { class: 'mb-join' }, 'Details')));
    return;
  }
  hide();
}

export const meetingRoutes = [
  ['/meetings', meetingsPage],
  ['/meetings/:id', meetingPage],
  ['/meetings/:id/room', roomPage],
];
