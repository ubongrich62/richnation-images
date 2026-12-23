// Live countdown for the 24 hours staff have to complete their guarantor forms.
import { h } from './ui.js';

// The 24 hours to complete guarantor forms, counting down live.
export function guarantorBox(gu) {
  const todo = gu?.to_do?.length ? gu.to_do : gu?.missing || [];
  if (!todo.length) return null;
  const list = h('div', { class: 'small', style: { marginTop: '4px' } }, 'Still to do: ', todo.join('; '), '.');
  if (gu.seconds_left == null) {
    return h('div', { class: 'alert warn g-countdown' }, h('div', null, h('strong', null, 'Please complete your guarantors.'), list), h('a', { class: 'btn sm', href: '#/guarantors' }, 'Do it now'));
  }
  const end = Date.now() + gu.seconds_left * 1000;
  const time = h('span', { class: 'g-time', 'aria-live': 'off' });
  const box = h('div', { class: 'alert warn g-countdown', role: 'status' },
    h('div', null, h('strong', null, `Complete your guarantor forms within ${gu.hours || 24} hours.`),
      h('div', { class: 'small' }, 'If they are not completed in time, your account will be paused until management reactivates it.'), list),
    h('div', { style: { display: 'grid', gap: '6px', justifyItems: 'end' } }, time, h('a', { class: 'btn sm', href: '#/guarantors' }, 'Do it now')));
  const pad = (n) => String(n).padStart(2, '0');
  const tick = () => {
    if (!box.isConnected && timer) { clearInterval(timer); return; }
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    time.textContent = left ? `${pad(Math.floor(left / 3600))}:${pad(Math.floor(left / 60) % 60)}:${pad(left % 60)} left` : 'Time is up';
    box.classList.toggle('late', left < 3 * 3600);
    if (!left) { clearInterval(timer); setTimeout(() => location.reload(), 1500); }
  };
  let timer = null;
  tick();
  timer = setInterval(tick, 1000);
  return box;
}

