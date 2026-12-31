// Voice notes in chat. Hold the microphone to record (up to 5 minutes), slide left to cancel, let go to send.
// Recordings play in the chat at normal speed or 1.5×. Only one voice note plays at a time.
import { h, toast } from './ui.js';
import { icon } from './icons.js';
import { fileUrl } from './api.js';

export const MAX_VOICE_MS = 5 * 60 * 1000;
const MIN_VOICE_MS = 700;
const CANCEL_PX = 90;
export const voiceSupported = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
export const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// The best recording format this phone offers: Opus in WebM (Android, computers), MP4 audio (iPhone), or Ogg.
function pickMime() {
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* try the next */ }
  }
  return '';
}

// ---------- player ----------
let playing = null; // the voice note playing now
const RATE_KEY = 'rng-voice-rate';
const savedRate = () => (localStorage.getItem(RATE_KEY) === '1.5' ? 1.5 : 1);

export function voicePlayer({ fileId, local, ms }) {
  let audio = null;
  const total = Math.max(1, ms || 0);
  const btn = h('button', { type: 'button', class: 'vn-play', 'aria-label': 'Play voice message' }, icon('play'));
  const fill = h('span', { class: 'vn-fill' });
  const knob = h('span', { class: 'vn-knob' });
  const bar = h('div', { class: 'vn-bar', role: 'slider', 'aria-label': 'Position in the voice message', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(total / 1000)), 'aria-valuenow': '0', tabindex: '0' }, h('span', { class: 'vn-track' }, fill), knob);
  const time = h('span', { class: 'vn-time' }, clock(total));
  const speed = h('button', { type: 'button', class: 'vn-speed', 'aria-label': 'Playback speed' }, savedRate() === 1.5 ? '1.5×' : '1×');
  const el = h('div', { class: 'voice-note' }, btn, h('div', { class: 'vn-mid' }, bar, time), speed, h('span', { class: 'vn-mic' }, icon('mic')));

  const show = (pos) => {
    const r = Math.min(1, Math.max(0, pos / (total / 1000)));
    fill.style.width = `${r * 100}%`; knob.style.left = `${r * 100}%`;
    time.textContent = audio && (pos > 0 || !audio.paused) ? clock(pos * 1000) : clock(total);
    bar.setAttribute('aria-valuenow', String(Math.round(pos)));
  };
  const setIcon = (on) => { btn.replaceChildren(icon(on ? 'pause' : 'play')); btn.setAttribute('aria-label', on ? 'Pause voice message' : 'Play voice message'); el.classList.toggle('on', on); };
  async function load() {
    if (audio) return audio;
    audio = new Audio();
    audio.preload = 'auto';
    audio.src = local || (await fileUrl(fileId));
    audio.playbackRate = savedRate();
    audio.addEventListener('timeupdate', () => show(audio.currentTime));
    audio.addEventListener('play', () => setIcon(true));
    audio.addEventListener('pause', () => setIcon(false));
    audio.addEventListener('ended', () => { setIcon(false); audio.currentTime = 0; show(0); time.textContent = clock(total); if (playing === audio) playing = null; });
    audio.addEventListener('error', () => { setIcon(false); toast('This voice message could not be played.', 'error'); });
    return audio;
  }
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      const a = await load();
      if (!a.paused) { a.pause(); return; }
      if (playing && playing !== a) playing.pause();
      playing = a;
      a.playbackRate = savedRate();
      await a.play();
    } catch { setIcon(false); toast('This voice message could not be played.', 'error'); }
  });
  speed.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = savedRate() === 1.5 ? 1 : 1.5;
    localStorage.setItem(RATE_KEY, String(next));
    speed.textContent = next === 1.5 ? '1.5×' : '1×';
    if (audio) audio.playbackRate = next;
  });
  const seekTo = async (ratio) => {
    const a = await load().catch(() => null);
    if (!a) return;
    const t = ratio * (total / 1000);
    try { a.currentTime = t; } catch { /* not ready yet */ }
    show(t);
  };
  bar.addEventListener('click', (e) => { e.stopPropagation(); const r = bar.getBoundingClientRect(); seekTo((e.clientX - r.left) / r.width); });
  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const now = audio ? audio.currentTime : 0;
    seekTo(Math.min(1, Math.max(0, (now + (e.key === 'ArrowRight' ? 5 : -5)) / (total / 1000))));
  });
  // Long-press and swipe gestures on the message must not start while using the player.
  ['pointerdown', 'touchstart'].forEach((ev) => el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
  return el;
}

// ---------- recorder ----------
// micBtn: the button to hold. panel: the bar shown while recording. onDone(blob, ms, mime) sends the recording.
export function holdToRecord({ micBtn, panel, onStart, onEnd, onDone }) {
  let rec = null, stream = null, chunks = [], startAt = 0, startX = 0, timer = null, cancelled = false, active = false, pointerId = null;
  const dot = h('span', { class: 'rec-dot' });
  const timeEl = h('span', { class: 'rec-time' }, '0:00');
  const hint = h('span', { class: 'rec-hint' }, icon('back'), ' Slide to cancel');
  panel.replaceChildren(dot, timeEl, hint);

  const stopTracks = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };
  function finish(send) {
    if (!active) return;
    active = false;
    clearInterval(timer);
    panel.classList.remove('show', 'cancelling');
    hint.style.transform = '';
    micBtn.classList.remove('recording');
    onEnd?.();
    const ms = Date.now() - startAt;
    cancelled = !send;
    if (send && ms < MIN_VOICE_MS) { cancelled = true; toast('Hold the microphone button to record a voice message.'); }
    if (rec && rec.state !== 'inactive') rec.stop(); else stopTracks();
    if (!send) navigator.vibrate?.(30);
  }
  async function start(e) {
    if (active || micBtn.disabled) return;
    e.preventDefault();
    pointerId = e.pointerId;
    try { micBtn.setPointerCapture(e.pointerId); } catch { /* fine */ }
    startX = e.clientX;
    let released = false;
    const earlyUp = () => { released = true; };
    micBtn.addEventListener('pointerup', earlyUp, { once: true });
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      micBtn.removeEventListener('pointerup', earlyUp);
      toast(err?.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for the RichNation app in your phone settings, then try again.' : 'No microphone was found on this device.', 'error');
      return;
    }
    micBtn.removeEventListener('pointerup', earlyUp);
    if (released) { stopTracks(); toast('Microphone ready. Now hold the button to record.'); return; } // the first tap only allowed the microphone
    const mime = pickMime();
    try { rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined); } catch { rec = new MediaRecorder(stream); }
    chunks = []; cancelled = false;
    rec.ondataavailable = (ev) => { if (ev.data?.size) chunks.push(ev.data); };
    rec.onstop = () => {
      stopTracks();
      const ms = Math.min(MAX_VOICE_MS, Date.now() - startAt);
      if (cancelled || !chunks.length) return;
      const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
      onDone(new Blob(chunks, { type }), ms, type);
    };
    rec.start(250);
    startAt = Date.now(); active = true;
    micBtn.classList.add('recording');
    panel.classList.add('show');
    timeEl.textContent = '0:00';
    navigator.vibrate?.(20);
    onStart?.();
    timer = setInterval(() => {
      const ms = Date.now() - startAt;
      timeEl.textContent = clock(ms);
      if (ms >= MAX_VOICE_MS) { toast('Voice messages can be up to 5 minutes. Sent.'); finish(true); }
    }, 250);
  }
  micBtn.addEventListener('pointerdown', start);
  micBtn.addEventListener('pointermove', (e) => {
    if (!active || e.pointerId !== pointerId) return;
    const dx = Math.min(0, e.clientX - startX);
    hint.style.transform = `translateX(${dx}px)`;
    panel.classList.toggle('cancelling', dx < -CANCEL_PX / 2);
    if (dx < -CANCEL_PX) { finish(false); toast('Voice message cancelled.'); }
  });
  micBtn.addEventListener('pointerup', (e) => { if (e.pointerId === pointerId) finish(true); });
  micBtn.addEventListener('pointercancel', () => finish(false));
  micBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  return { cancel: () => finish(false), get active() { return active; } };
}
