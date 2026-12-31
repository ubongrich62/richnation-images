// Video meetings. Management books a meeting (everyone, one department or chosen staff); the invited staff get a
// notification, a reminder 10 minutes before and a "Join now" alert when it starts. The video runs through
// Cloudflare's video service (Realtime SFU) in the company's own Cloudflare account: the secret key stays here in the
// Worker, and every request to the service is checked here first (only invited staff can join, and only people in
// the same meeting can receive each other's video).
import { json, readJson, str, int, oneOf, bad, forbidden, notFound, can, audit, notify, pushLive, HttpError } from '../lib.js';

const ACTIVE_STAFF = "status IN ('active','restricted','invited')";
const TRACK_NAMES = ['audio', 'video', 'screen'];
const ONLINE = "p.left_at IS NULL AND p.removed = 0 AND p.last_seen_at > datetime('now', '-40 seconds')";

export const videoReady = (env) => !!(env.CALLS_APP_ID && env.CALLS_APP_SECRET);
const isHost = (user) => can(user, 'announce');

// One request to Cloudflare's video service.
async function sfu(env, path, method = 'POST', body) {
  if (!videoReady(env)) throw new HttpError(503, 'Video meetings are still being set up. Please try again later.', 'video_not_ready');
  const base = env.CALLS_API_BASE || 'https://rtc.live.cloudflare.com/v1';
  let r;
  try {
    r = await fetch(`${base}/apps/${env.CALLS_APP_ID}${path}`, {
      method,
      headers: { Authorization: `Bearer ${env.CALLS_APP_SECRET}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new HttpError(502, 'The video service could not be reached. Check your internet and try again.', 'video_unreachable');
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.errorCode) {
    console.log('video service error', r.status, d.errorCode, d.errorDescription);
    throw new HttpError(502, 'The video service did not accept the request. Please try again.', 'video_error');
  }
  return d;
}

// A Lagos date and time from the form ('YYYY-MM-DDTHH:MM') as UTC ('YYYY-MM-DD HH:MM:SS'). Lagos is UTC+1 all year.
function lagosToUtc(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(String(v || ''));
  if (!m) throw bad('Choose the date and time of the meeting.');
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 1, +m[5]);
  if (isNaN(t)) throw bad('Choose the date and time of the meeting.');
  return new Date(t).toISOString().slice(0, 19).replace('T', ' ');
}
const lagosLabel = (utc) => new Date(utc.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function loadMeeting(env, id) {
  const m = await env.DB.prepare('SELECT m.*, s.full_name AS host_name, d.name AS department_name FROM meetings m JOIN staff s ON s.id = m.created_by LEFT JOIN departments d ON d.id = m.department_id WHERE m.id = ?').bind(id).first();
  if (!m) throw notFound();
  return m;
}
async function invited(env, id, staffId) {
  return !!(await env.DB.prepare('SELECT 1 FROM meeting_invites WHERE meeting_id = ? AND staff_id = ?').bind(id, staffId).first());
}
async function mustSee(env, m, user) {
  if (isHost(user) || m.created_by === user.id || (await invited(env, m.id, user.id))) return;
  throw notFound();
}
const inviteeIds = async (env, id) => (await env.DB.prepare('SELECT staff_id FROM meeting_invites WHERE meeting_id = ?').bind(id).all()).results.map((x) => x.staff_id);
// Everyone who should hear about a change: the invited staff and the person who booked it.
async function everyone(env, m) {
  return [...new Set([...(await inviteeIds(env, m.id)), m.created_by])];
}
async function myRow(env, meetingId, userId) {
  return env.DB.prepare('SELECT * FROM meeting_participants WHERE meeting_id = ? AND staff_id = ? AND left_at IS NULL ORDER BY id DESC LIMIT 1').bind(meetingId, userId).first();
}
async function liveIds(env, meetingId) {
  return (await env.DB.prepare(`SELECT DISTINCT p.staff_id FROM meeting_participants p WHERE p.meeting_id = ? AND ${ONLINE}`).bind(meetingId).all()).results.map((x) => x.staff_id);
}
// Tell the people in the room that something changed, so they update at once (they also check every few seconds).
async function poke(env, meetingId, what) {
  const ids = await liveIds(env, meetingId);
  if (ids.length) await pushLive(env, ids, { type: 'meeting', meeting_id: meetingId, what });
}

// ---------- booking and the list ----------
export async function listMeetings(request, env, ctx) {
  const host = isHost(ctx.user);
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.title, m.agenda, m.starts_at, m.duration_min, m.audience, m.status, m.started_at, m.ended_at, m.created_by,
       s.full_name AS host_name, d.name AS department_name,
       (SELECT COUNT(*) FROM meeting_invites i WHERE i.meeting_id = m.id) AS invited,
       (SELECT COUNT(DISTINCT p.staff_id) FROM meeting_participants p JOIN meeting_invites i ON i.meeting_id = p.meeting_id AND i.staff_id = p.staff_id WHERE p.meeting_id = m.id) AS attended,
       (SELECT COUNT(DISTINCT p.staff_id) FROM meeting_participants p WHERE p.meeting_id = m.id AND ${ONLINE}) AS in_room
     FROM meetings m JOIN staff s ON s.id = m.created_by LEFT JOIN departments d ON d.id = m.department_id
     WHERE (m.starts_at > datetime('now', '-60 days') OR m.status = 'live')
       ${host ? '' : 'AND (m.created_by = ? OR EXISTS (SELECT 1 FROM meeting_invites i WHERE i.meeting_id = m.id AND i.staff_id = ?))'}
     ORDER BY (m.status = 'live') DESC, m.starts_at DESC LIMIT 100`
  ).bind(...(host ? [] : [ctx.user.id, ctx.user.id])).all();
  return json({ items: results, can_host: host, video_ready: videoReady(env) });
}

// Live meetings this person is invited to, and the next one today (for the banner and the dashboard).
export async function meetingsNow(request, env, ctx) {
  const host = isHost(ctx.user);
  const mine = host ? '' : 'AND (m.created_by = ? OR EXISTS (SELECT 1 FROM meeting_invites i WHERE i.meeting_id = m.id AND i.staff_id = ?))';
  const binds = host ? [] : [ctx.user.id, ctx.user.id];
  const live = (await env.DB.prepare(`SELECT m.id, m.title, m.started_at FROM meetings m WHERE m.status = 'live' ${mine} ORDER BY m.started_at DESC LIMIT 3`).bind(...binds).all()).results;
  const next = await env.DB.prepare(`SELECT m.id, m.title, m.starts_at, m.duration_min FROM meetings m WHERE m.status = 'scheduled' AND m.starts_at > datetime('now', '-30 minutes') AND m.starts_at < datetime('now', '+1 day') ${mine} ORDER BY m.starts_at LIMIT 1`).bind(...binds).first();
  return json({ live, next: next || null });
}

export async function createMeeting(request, env, ctx) {
  if (!isHost(ctx.user)) throw forbidden();
  const b = await readJson(request, 20_000);
  const title = str(b.title, { min: 3, max: 120, name: 'Meeting title' });
  const agenda = str(b.agenda || '', { max: 3000, name: 'Agenda', trim: false }).trim();
  const startsAt = lagosToUtc(b.starts_at);
  if (startsAt < new Date(Date.now() - 5 * 60000).toISOString().slice(0, 19).replace('T', ' ')) throw bad('The meeting time has already passed. Choose a time from now on.');
  const duration = int(b.duration_min ?? 60, { min: 10, max: 480, name: 'Length' });
  const audience = oneOf(b.audience, ['all', 'department', 'staff'], 'Who is invited');
  let deptId = null, ids = [];
  if (audience === 'all') ids = (await env.DB.prepare(`SELECT id FROM staff WHERE ${ACTIVE_STAFF}`).all()).results.map((x) => x.id);
  else if (audience === 'department') {
    deptId = int(b.department_id, { min: 1, name: 'Department' });
    ids = (await env.DB.prepare(`SELECT id FROM staff WHERE ${ACTIVE_STAFF} AND department_id = ?`).bind(deptId).all()).results.map((x) => x.id);
  } else {
    const wanted = [...new Set((Array.isArray(b.staff_ids) ? b.staff_ids : []).map((x) => int(x, { min: 1 })))].slice(0, 500);
    if (!wanted.length) throw bad('Choose at least one staff member.');
    ids = (await env.DB.prepare(`SELECT id FROM staff WHERE ${ACTIVE_STAFF} AND id IN (${wanted.map(() => '?').join(',')})`).bind(...wanted).all()).results.map((x) => x.id);
  }
  ids = ids.filter((x) => x !== ctx.user.id);
  if (!ids.length) throw bad('Nobody would be invited. Check who you are inviting.');
  const r = await env.DB.prepare('INSERT INTO meetings (title, agenda, starts_at, duration_min, audience, department_id, created_by) VALUES (?,?,?,?,?,?,?)')
    .bind(title, agenda, startsAt, duration, audience, deptId, ctx.user.id).run();
  const id = r.meta.last_row_id;
  for (let i = 0; i < ids.length; i += 50) {
    await env.DB.batch(ids.slice(i, i + 50).map((sid) => env.DB.prepare('INSERT OR IGNORE INTO meeting_invites (meeting_id, staff_id) VALUES (?,?)').bind(id, sid)));
  }
  await audit(env, ctx, 'meeting.create', 'meeting', id, { title, audience, invited: ids.length, starts_at: startsAt });
  await notify(env, ids, `Meeting: ${title}`, `${lagosLabel(startsAt)} (Nigeria time), with ${ctx.user.full_name}. You will get a reminder 10 minutes before. Tap to see the details.`, '#/meetings/' + id, { tag: 'meeting-' + id });
  return json({ ok: true, id, invited: ids.length });
}

export async function getMeeting(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const m = await loadMeeting(env, id);
  await mustSee(env, m, ctx.user);
  return json({ meeting: m, can_host: isHost(ctx.user), video_ready: videoReady(env), invited: (await env.DB.prepare('SELECT COUNT(*) AS n FROM meeting_invites WHERE meeting_id = ?').bind(id).first()).n });
}

export async function cancelMeeting(request, env, ctx) {
  if (!isHost(ctx.user)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const m = await loadMeeting(env, id);
  if (m.status !== 'scheduled') throw bad(m.status === 'live' ? 'The meeting has started. End it instead.' : 'This meeting is already over.');
  await env.DB.prepare("UPDATE meetings SET status = 'cancelled' WHERE id = ?").bind(id).run();
  await audit(env, ctx, 'meeting.cancel', 'meeting', id, { title: m.title });
  await notify(env, await inviteeIds(env, id), `Meeting cancelled: ${m.title}`, `The meeting on ${lagosLabel(m.starts_at)} will not hold.`, '#/meetings/' + id, { tag: 'meeting-' + id });
  return json({ ok: true });
}

export async function startMeeting(request, env, ctx) {
  if (!isHost(ctx.user)) throw forbidden();
  if (!videoReady(env)) throw new HttpError(503, 'Video meetings are still being set up. Please try again later.', 'video_not_ready');
  const id = int(ctx.params.id, { min: 1 });
  const m = await loadMeeting(env, id);
  if (m.status === 'live') return json({ ok: true, already: true });
  if (m.status !== 'scheduled') throw bad('This meeting is already over. Book a new one.');
  await env.DB.prepare("UPDATE meetings SET status = 'live', started_at = datetime('now') WHERE id = ?").bind(id).run();
  await audit(env, ctx, 'meeting.start', 'meeting', id, { title: m.title });
  await notify(env, await inviteeIds(env, id), `Meeting started: ${m.title}`, `${ctx.user.full_name} has started the meeting. Tap to join now.`, '#/meetings/' + id + '/room', { tag: 'meeting-' + id });
  return json({ ok: true });
}

export async function endMeeting(request, env, ctx) {
  if (!isHost(ctx.user)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const m = await loadMeeting(env, id);
  if (m.status !== 'live') throw bad('This meeting is not running.');
  const ids = await liveIds(env, id);
  await env.DB.batch([
    env.DB.prepare("UPDATE meetings SET status = 'ended', ended_at = datetime('now') WHERE id = ?").bind(id),
    env.DB.prepare("UPDATE meeting_participants SET left_at = datetime('now') WHERE meeting_id = ? AND left_at IS NULL").bind(id),
  ]);
  await audit(env, ctx, 'meeting.end', 'meeting', id, { title: m.title });
  if (ids.length) await pushLive(env, ids, { type: 'meeting', meeting_id: id, what: 'ended' });
  return json({ ok: true });
}

// ---------- in the room ----------
export async function joinMeeting(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const m = await loadMeeting(env, id);
  await mustSee(env, m, ctx.user);
  if (m.status === 'scheduled') throw bad(isHost(ctx.user) ? 'Press "Start meeting" first.' : 'The meeting has not started yet. You will get a notification when it starts.');
  if (m.status !== 'live') throw bad('This meeting is over.');
  const gone = await env.DB.prepare('SELECT 1 FROM meeting_participants WHERE meeting_id = ? AND staff_id = ? AND removed = 1').bind(id, ctx.user.id).first();
  if (gone) throw forbidden('The host removed you from this meeting.');
  const s = await sfu(env, '/sessions/new', 'POST');
  if (!s.sessionId) throw new HttpError(502, 'The video service did not answer. Please try again.', 'video_error');
  await env.DB.batch([
    env.DB.prepare("UPDATE meeting_participants SET left_at = datetime('now') WHERE meeting_id = ? AND staff_id = ? AND left_at IS NULL").bind(id, ctx.user.id),
    env.DB.prepare('INSERT INTO meeting_participants (meeting_id, staff_id, session_id, mic, cam) VALUES (?,?,?,?,?)').bind(id, ctx.user.id, s.sessionId, 1, 1),
  ]);
  await poke(env, id, 'people');
  return json({ ok: true, session_id: s.sessionId, ice_servers: [{ urls: 'stun:stun.cloudflare.com:3478' }], host: isHost(ctx.user), mute_seq: m.mute_seq });
}

async function inRoom(env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const m = await env.DB.prepare('SELECT id, status, mute_seq, created_by, title FROM meetings WHERE id = ?').bind(id).first();
  if (!m) throw notFound();
  const me = await myRow(env, id, ctx.user.id);
  if (!me) throw bad('You are not in this meeting. Join it again.');
  if (me.removed) throw forbidden('The host removed you from this meeting.');
  if (m.status !== 'live') throw bad('This meeting is over.');
  return { id, m, me };
}

// Send my camera, microphone or screen to the meeting.
export async function publishTracks(request, env, ctx) {
  const { id, me } = await inRoom(env, ctx);
  const b = await readJson(request, 200_000);
  const sdp = str(b.sdp, { min: 10, max: 150_000, name: 'Connection', trim: false });
  const tracks = (Array.isArray(b.tracks) ? b.tracks : []).slice(0, 3).map((t) => ({ mid: str(t.mid, { min: 1, max: 20, name: 'Track' }), name: oneOf(t.name, TRACK_NAMES, 'Track') }));
  if (!tracks.length) throw bad('Nothing to send.');
  const r = await sfu(env, `/sessions/${me.session_id}/tracks/new`, 'POST', {
    sessionDescription: { type: 'offer', sdp },
    tracks: tracks.map((t) => ({ location: 'local', mid: t.mid, trackName: t.name })),
  });
  const ok = (r.tracks || []).filter((t) => !t.errorCode).map((t) => t.trackName);
  const names = [...new Set([...JSON.parse(me.tracks || '[]'), ...ok])].filter((n) => TRACK_NAMES.includes(n));
  await env.DB.prepare("UPDATE meeting_participants SET tracks = ?, last_seen_at = datetime('now') WHERE id = ?").bind(JSON.stringify(names), me.id).run();
  await poke(env, id, 'people');
  return json({ ok: true, sdp: r.sessionDescription?.sdp, tracks: r.tracks || [] });
}

// Stop sending something (for example screen sharing).
export async function unpublishTracks(request, env, ctx) {
  const { id, me } = await inRoom(env, ctx);
  const b = await readJson(request, 5000);
  const names = (Array.isArray(b.names) ? b.names : []).map((n) => oneOf(n, TRACK_NAMES, 'Track'));
  const mids = (Array.isArray(b.mids) ? b.mids : []).slice(0, 3).map((x) => str(x, { min: 1, max: 20 }));
  if (mids.length) await sfu(env, `/sessions/${me.session_id}/tracks/close`, 'PUT', { tracks: mids.map((mid) => ({ mid })), force: true }).catch(() => null);
  const left = JSON.parse(me.tracks || '[]').filter((n) => !names.includes(n));
  await env.DB.prepare('UPDATE meeting_participants SET tracks = ? WHERE id = ?').bind(JSON.stringify(left), me.id).run();
  await poke(env, id, 'people');
  return json({ ok: true });
}

// Receive other people's video and sound. Only from people who are in this same meeting right now.
export async function pullTracks(request, env, ctx) {
  const { id, me } = await inRoom(env, ctx);
  const b = await readJson(request, 20_000);
  const want = (Array.isArray(b.tracks) ? b.tracks : []).slice(0, 40).map((t) => ({ session_id: str(t.session_id, { min: 8, max: 100, name: 'Person' }), name: oneOf(t.name, TRACK_NAMES, 'Track') }));
  if (!want.length) throw bad('Nothing to receive.');
  const sessions = [...new Set(want.map((t) => t.session_id))];
  const { results } = await env.DB.prepare(`SELECT p.session_id, p.tracks FROM meeting_participants p WHERE p.meeting_id = ? AND ${ONLINE} AND p.session_id IN (${sessions.map(() => '?').join(',')})`).bind(id, ...sessions).all();
  const allowed = new Map(results.map((r) => [r.session_id, JSON.parse(r.tracks || '[]')]));
  const ok = want.filter((t) => t.session_id !== me.session_id && allowed.get(t.session_id)?.includes(t.name));
  if (!ok.length) return json({ ok: true, tracks: [], sdp: null, renegotiate: false });
  const r = await sfu(env, `/sessions/${me.session_id}/tracks/new`, 'POST', { tracks: ok.map((t) => ({ location: 'remote', sessionId: t.session_id, trackName: t.name })) });
  return json({ ok: true, tracks: r.tracks || [], sdp: r.sessionDescription?.sdp || null, renegotiate: !!r.requiresImmediateRenegotiation });
}

export async function renegotiate(request, env, ctx) {
  const { me } = await inRoom(env, ctx);
  const b = await readJson(request, 200_000);
  const sdp = str(b.sdp, { min: 10, max: 150_000, name: 'Connection', trim: false });
  await sfu(env, `/sessions/${me.session_id}/renegotiate`, 'PUT', { sessionDescription: { type: 'answer', sdp } });
  return json({ ok: true });
}

// Stop receiving tracks (someone left or stopped sharing their screen).
export async function closeTracks(request, env, ctx) {
  const { me } = await inRoom(env, ctx);
  const b = await readJson(request, 5000);
  const mids = (Array.isArray(b.mids) ? b.mids : []).slice(0, 40).map((x) => str(x, { min: 1, max: 20 }));
  if (mids.length) await sfu(env, `/sessions/${me.session_id}/tracks/close`, 'PUT', { tracks: mids.map((mid) => ({ mid })), force: true }).catch(() => null);
  return json({ ok: true });
}

// Every few seconds: "I am still here, my microphone is on/off", and the answer is who is in the room.
export async function roomState(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const m = await env.DB.prepare('SELECT id, title, status, mute_seq, created_by FROM meetings WHERE id = ?').bind(id).first();
  if (!m) throw notFound();
  const me = await myRow(env, id, ctx.user.id);
  if (!me) {
    const last = await env.DB.prepare('SELECT removed FROM meeting_participants WHERE meeting_id = ? AND staff_id = ? ORDER BY id DESC LIMIT 1').bind(id, ctx.user.id).first();
    return json({ status: m.status, gone: true, removed: !!last?.removed, people: [] });
  }
  if (me.removed) return json({ status: m.status, gone: true, removed: true, people: [] });
  const b = await readJson(request, 2000).catch(() => ({}));
  const mic = b.mic ? 1 : 0, cam = b.cam ? 1 : 0, hand = b.hand ? 1 : 0;
  const changed = mic !== me.mic || cam !== me.cam || hand !== me.hand;
  await env.DB.prepare("UPDATE meeting_participants SET mic = ?, cam = ?, hand = ?, last_seen_at = datetime('now') WHERE id = ?").bind(mic, cam, hand, me.id).run();
  if (changed) await poke(env, id, 'people');
  const { results } = await env.DB.prepare(
    `SELECT p.staff_id, p.session_id, p.tracks, p.mic, p.cam, p.hand, p.joined_at, s.full_name, s.photo_file_id, s.role
     FROM meeting_participants p JOIN staff s ON s.id = p.staff_id WHERE p.meeting_id = ? AND ${ONLINE} ORDER BY p.joined_at`
  ).bind(id).all();
  const HOSTS = ['super_admin', 'admin', 'hr'];
  return json({
    status: m.status, title: m.title, mute_seq: m.mute_seq, gone: m.status !== 'live', removed: false,
    people: results.map((p) => ({ staff_id: p.staff_id, session_id: p.session_id, tracks: JSON.parse(p.tracks || '[]'), mic: !!p.mic, cam: !!p.cam, hand: !!p.hand, name: p.full_name, photo_file_id: p.photo_file_id, host: HOSTS.includes(p.role), me: p.staff_id === ctx.user.id })),
  });
}

export async function leaveMeeting(request, env, ctx) {
  const id = int(ctx.params.id, { min: 1 });
  const r = await env.DB.prepare("UPDATE meeting_participants SET left_at = datetime('now') WHERE meeting_id = ? AND staff_id = ? AND left_at IS NULL").bind(id, ctx.user.id).run();
  if (r.meta.changes) await poke(env, id, 'people');
  return json({ ok: true });
}

// ---------- host controls ----------
export async function muteAll(request, env, ctx) {
  if (!isHost(ctx.user)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const m = await loadMeeting(env, id);
  if (m.status !== 'live') throw bad('This meeting is not running.');
  await env.DB.prepare('UPDATE meetings SET mute_seq = mute_seq + 1 WHERE id = ?').bind(id).run();
  await poke(env, id, 'mute');
  return json({ ok: true });
}

export async function removeParticipant(request, env, ctx) {
  if (!isHost(ctx.user)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const b = await readJson(request, 2000);
  const sid = int(b.staff_id, { min: 1, name: 'Staff member' });
  if (sid === ctx.user.id) throw bad('You cannot remove yourself. Leave the meeting instead.');
  const m = await loadMeeting(env, id);
  const target = await env.DB.prepare('SELECT full_name, role FROM staff WHERE id = ?').bind(sid).first();
  if (!target) throw notFound();
  if (target.role === 'super_admin') throw forbidden('The Owner cannot be removed from a meeting.');
  const r = await env.DB.prepare("UPDATE meeting_participants SET removed = 1, left_at = COALESCE(left_at, datetime('now')) WHERE meeting_id = ? AND staff_id = ? AND left_at IS NULL").bind(id, sid).run();
  if (!r.meta.changes) throw bad('That person is not in the meeting.');
  await audit(env, ctx, 'meeting.remove', 'meeting', id, { title: m.title, staff: target.full_name });
  await pushLive(env, [sid], { type: 'meeting', meeting_id: id, what: 'removed' });
  await poke(env, id, 'people');
  return json({ ok: true });
}

// Who was invited, who came, when, and for how long.
export async function attendance(request, env, ctx) {
  if (!isHost(ctx.user)) throw forbidden();
  const id = int(ctx.params.id, { min: 1 });
  const m = await loadMeeting(env, id);
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.full_name, d.name AS department_name,
       (SELECT MIN(p.joined_at) FROM meeting_participants p WHERE p.meeting_id = ? AND p.staff_id = s.id) AS first_joined,
       (SELECT CAST(SUM((julianday(COALESCE(p.left_at, p.last_seen_at)) - julianday(p.joined_at)) * 1440) AS INTEGER) FROM meeting_participants p WHERE p.meeting_id = ? AND p.staff_id = s.id) AS minutes,
       (SELECT MAX(p.removed) FROM meeting_participants p WHERE p.meeting_id = ? AND p.staff_id = s.id) AS removed,
       EXISTS (SELECT 1 FROM meeting_invites i WHERE i.meeting_id = ? AND i.staff_id = s.id) AS was_invited
     FROM staff s LEFT JOIN departments d ON d.id = s.department_id
     WHERE s.id IN (SELECT staff_id FROM meeting_invites WHERE meeting_id = ? UNION SELECT staff_id FROM meeting_participants WHERE meeting_id = ?)
     ORDER BY first_joined IS NULL, first_joined, s.full_name`
  ).bind(id, id, id, id, id, id).all();
  const came = results.filter((r) => r.was_invited && r.first_joined).length;
  return json({ meeting: m, items: results, came, invited: results.filter((r) => r.was_invited).length, missed: results.filter((r) => r.was_invited && !r.first_joined).length });
}

// ---------- every 5 minutes ----------
export async function meetingsCron(env) {
  // Reminder 10 minutes before.
  const soon = (await env.DB.prepare("SELECT id, title, starts_at FROM meetings WHERE status = 'scheduled' AND reminded = 0 AND starts_at <= datetime('now', '+11 minutes') AND starts_at > datetime('now', '-30 minutes')").all()).results;
  for (const m of soon) {
    await env.DB.prepare('UPDATE meetings SET reminded = 1 WHERE id = ?').bind(m.id).run();
    const mins = Math.max(0, Math.round((new Date(m.starts_at.replace(' ', 'T') + 'Z') - Date.now()) / 60000));
    await notify(env, await everyone(env, m), `Meeting soon: ${m.title}`, mins > 1 ? `Starts in about ${mins} minutes. You will be told the moment it starts.` : 'Starts now. You will be told the moment the host opens it.', '#/meetings/' + m.id, { tag: 'meeting-' + m.id });
  }
  // A meeting nobody is in any more, well past its time, ends by itself.
  const stale = (await env.DB.prepare(
    `SELECT m.id FROM meetings m WHERE m.status = 'live' AND datetime(m.started_at, '+' || (m.duration_min + 60) || ' minutes') < datetime('now')
       AND NOT EXISTS (SELECT 1 FROM meeting_participants p WHERE p.meeting_id = m.id AND ${ONLINE.replace("'-40 seconds'", "'-10 minutes'")})`
  ).all()).results;
  for (const m of stale) {
    await env.DB.batch([
      env.DB.prepare("UPDATE meetings SET status = 'ended', ended_at = datetime('now') WHERE id = ?").bind(m.id),
      env.DB.prepare("UPDATE meeting_participants SET left_at = last_seen_at WHERE meeting_id = ? AND left_at IS NULL").bind(m.id),
    ]);
  }
}
