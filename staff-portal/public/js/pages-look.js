// Management: choose the animations and effects for both sites, with a live preview on your own screen.
import { h, pageHead, toast, confirmBox } from './ui.js';
import { icon } from './icons.js';
import { get, put, act } from './api.js';
import { crystals } from './pwa.js';
import { applyLook, welcomeBurst, playSplash, splashMs } from './look.js';

const CHOICES = [
  { key: 'splash', title: 'Opening animation', help: 'Shown when the app is opened.', opts: [['full', 'Full (logo and welcome words)'], ['short', 'Short (logo only)'], ['off', 'Off']] },
  { key: 'login_bg', title: 'Login page background', help: 'Behind the login box and the install screens.', opts: [['crystals', 'Glow and crystals'], ['glow', 'Glow only'], ['stars', 'Twinkling stars'], ['waves', 'Moving waves'], ['plain', 'Plain']] },
  { key: 'app_bg', title: 'Background inside the portal', help: 'Behind every page after logging in.', opts: [['plain', 'Plain'], ['glow', 'Soft orange glow'], ['aurora', 'Slowly moving glow']] },
  { key: 'page', title: 'How pages appear', help: 'When someone opens a page from the menu.', opts: [['rise', 'Rise (cards one after another)'], ['fade', 'Fade'], ['slide', 'Slide in'], ['zoom', 'Zoom'], ['flip', 'Flip'], ['none', 'No animation']] },
  { key: 'welcome', title: 'Welcome after logging in', help: '“Welcome, name” with the logo.', opts: [['burst', 'Burst of sparks'], ['confetti', 'Confetti'], ['simple', 'Simple'], ['none', 'Off']] },
  { key: 'cards', title: 'Cards when the mouse is over them', help: 'On computers.', opts: [['lift', 'Lift up'], ['glow', 'Orange glow'], ['none', 'Nothing']] },
  { key: 'motion', title: 'Amount of movement', help: '“Gentle” plays each effect once instead of looping. “Off” stops all animation. Phones set to reduce motion always get “Off”.', opts: [['full', 'Full'], ['gentle', 'Gentle'], ['off', 'Off']] },
];
const SWITCHES = [
  { key: 'ripple', title: 'Ripple when a button is pressed' },
  { key: 'shine', title: 'Shine across the logo and main buttons' },
  { key: 'glass', title: 'Frosted glass login box' },
];

async function lookPage() {
  const r = await get('/api/look');
  let saved = { ...r.look };
  let draft = { ...r.look };
  applyLook(draft, { save: false });

  const note = h('span', { class: 'note small muted' });
  const saveBtn = h('button', { class: 'btn', disabled: true }, icon('check'), 'Save for everyone');
  const undoBtn = h('button', { class: 'btn secondary', disabled: true }, icon('undo'), 'Undo changes');
  const groups = [];
  const changed = () => Object.keys(draft).some((k) => draft[k] !== saved[k]);
  const refresh = () => {
    groups.forEach((g) => g());
    const c = changed();
    saveBtn.disabled = !c; undoBtn.disabled = !c;
    note.textContent = c ? 'You are previewing on your screen only. Press “Save for everyone” to use it on both sites.' : 'This is the look everyone has now.';
  };
  const set = (k, v) => { draft = { ...draft, [k]: v }; applyLook(draft, { save: false }); refresh(); };

  const cards = CHOICES.map((c) => {
    const box = h('div', { class: 'look-opts', role: 'radiogroup', 'aria-label': c.title });
    groups.push(() => box.replaceChildren(...c.opts.map(([v, label]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(draft[c.key] === v), class: draft[c.key] === v ? 'on' : '', onclick: () => set(c.key, v),
    }, label))));
    return h('div', { class: 'card look-item' }, h('h3', null, c.title), h('p', { class: 'small muted' }, c.help), box);
  });
  const switches = h('div', { class: 'card look-item' }, h('h3', null, 'Small touches'),
    SWITCHES.map((sw) => {
      const box = h('input', { type: 'checkbox', onchange: (e) => set(sw.key, e.target.checked) });
      groups.push(() => { box.checked = !!draft[sw.key]; });
      return h('label', { class: 'check', style: { marginTop: '8px' } }, box, h('span', null, sw.title));
    }));

  // Preview area
  const stage = h('div', { class: 'look-stage' }, crystals(), h('div', { class: 'mini' }, 'Login background'));
  const replay = (fn) => () => fn();
  const preview = h('div', { class: 'card' },
    h('h3', null, icon('eye'), ' Preview'),
    h('p', { class: 'small muted' }, 'Every choice shows straight away on your own screen. Try the buttons below, hover over the cards, and press a button to see the ripple.'),
    stage,
    h('div', { class: 'actions', style: { marginTop: '12px', flexWrap: 'wrap' } },
      h('button', { class: 'btn secondary', onclick: replay(() => {
        if (!splashMs()) return toast('The opening animation is off.', 'info');
        if (!playSplash()) toast('Reopen the app to see the opening animation.', 'info');
      }) }, icon('sparkle'), 'Play opening'),
      h('button', { class: 'btn secondary', onclick: replay(() => {
        if (draft.welcome === 'none' || draft.motion === 'off') return toast('The welcome animation is off.', 'info');
        welcomeBurst('Ada');
      }) }, icon('star'), 'Play welcome'),
      h('button', { class: 'btn secondary', onclick: replay(() => {
        const main = page.parentElement; if (!main) return;
        page.classList.remove('page-enter'); void page.offsetWidth; page.classList.add('page-enter');
      }) }, icon('refresh'), 'Play page change'),
      h('button', { class: 'btn shine' }, 'Sample button')),
    h('div', { class: 'grid grid-3', style: { marginTop: '12px' } },
      ['Reports', 'Wallet', 'Tasks'].map((t, i) => h('div', { class: 'stat' }, h('div', { class: 'label' }, t), h('div', { class: 'value' }, [12, '₦80k', 5][i]), h('div', { class: 'sub' }, 'Hover over me')))));

  saveBtn.addEventListener('click', async () => {
    const res = await act(() => put('/api/admin/look', draft), 'Saved. Everyone gets the new look the next time the app opens.');
    if (!res) return;
    saved = { ...res.look }; draft = { ...res.look };
    applyLook(saved); refresh();
  });
  undoBtn.addEventListener('click', () => { draft = { ...saved }; applyLook(draft, { save: false }); refresh(); });
  const resetBtn = h('button', { class: 'btn ghost', onclick: async () => {
    if (!(await confirmBox('Use the original look?', 'This puts back the look the portal started with, for everyone.', { okText: 'Use original look' }))) return;
    const res = await act(() => put('/api/admin/look', { reset: true }), 'The original look is back.');
    if (!res) return;
    saved = { ...res.look }; draft = { ...res.look }; applyLook(saved); refresh();
  } }, 'Original look');

  // Leaving the page without saving: go back to the saved look.
  const leave = () => { if (!document.body.contains(page)) { applyLook(saved, { save: false }); removeEventListener('hashchange', check); } };
  const check = () => setTimeout(leave, 50);
  addEventListener('hashchange', check);

  const page = h('div', null,
    pageHead('Look & animations'),
    h('p', { class: 'muted' }, 'Choose the animations and effects for the Staff and Management sites. Change them at any time.'),
    preview,
    h('div', { class: 'grid grid-2' }, cards, switches),
    h('div', { class: 'look-bar' }, note, resetBtn, undoBtn, saveBtn));
  refresh();
  return page;
}

export const lookRoutes = [['/admin/look', lookPage]];
