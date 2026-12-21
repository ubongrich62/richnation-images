// Word-style report editor: simple toolbar, a "paper" page, ready templates, Word download, print to PDF.
import { icon } from './icons.js';
import { h, fmtDate, cap } from './ui.js';

export const TEMPLATES = {
  daily: `<h2>1. Date and hours worked</h2><p>Date: </p><p>Time started: &nbsp; &nbsp; Time finished: </p>
<h2>2. Tasks completed today</h2><ul><li></li></ul>
<h2>3. Results / numbers achieved</h2><table><tbody><tr><th>Target</th><th>Achieved</th><th>Comment</th></tr><tr><td></td><td></td><td></td></tr></tbody></table>
<h2>4. Challenges faced</h2><ul><li></li></ul>
<h2>5. Plan for tomorrow</h2><ul><li></li></ul>
<h2>6. Support needed from management</h2><p></p>`,
  weekly: `<h2>1. Summary of the week</h2><p></p>
<h2>2. Key tasks completed</h2><ul><li></li></ul>
<h2>3. Results against weekly targets</h2><table><tbody><tr><th>Target</th><th>Achieved</th><th>% done</th></tr><tr><td></td><td></td><td></td></tr></tbody></table>
<h2>4. Challenges and how they were handled</h2><ul><li></li></ul>
<h2>5. Lessons learned</h2><p></p>
<h2>6. Goals for next week</h2><ul><li></li></ul>
<h2>7. Support needed</h2><p></p>`,
  monthly: `<h2>1. Executive summary</h2><p></p>
<h2>2. Achievements this month</h2><ul><li></li></ul>
<h2>3. Performance against monthly targets (KPIs)</h2><table><tbody><tr><th>KPI</th><th>Target</th><th>Achieved</th><th>Comment</th></tr><tr><td></td><td></td><td></td><td></td></tr></tbody></table>
<h2>4. Challenges and risks</h2><ul><li></li></ul>
<h2>5. Customer / team feedback</h2><p></p>
<h2>6. Ideas to improve</h2><ul><li></li></ul>
<h2>7. Goals for next month</h2><ul><li></li></ul>
<h2>8. Support needed</h2><p></p>`,
  yearly: `<h2>1. Overview of the year</h2><p></p>
<h2>2. Major achievements</h2><ul><li></li></ul>
<h2>3. Targets vs results</h2><table><tbody><tr><th>Goal</th><th>Result</th><th>Comment</th></tr><tr><td></td><td></td><td></td></tr></tbody></table>
<h2>4. Skills learned and training completed</h2><ul><li></li></ul>
<h2>5. Challenges</h2><ul><li></li></ul>
<h2>6. Handover notes (work in progress, contacts, passwords handed to IT)</h2><p>Complete this before annual leave.</p>
<h2>7. Goals and development plan for next year</h2><ul><li></li></ul>`,
};

function cmd(name, value = null) {
  document.execCommand(name, false, value);
}

export function createEditor(initialHtml, { onChange } = {}) {
  const paper = h('div', { class: 'paper', contenteditable: 'true', spellcheck: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Report' });
  paper.innerHTML = initialHtml || '';
  const btn = (label, title, fn) => h('button', { type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: () => { paper.focus(); fn(); onChange?.(); } }, label);
  const heading = h('select', { title: 'Text style', onchange: (e) => { paper.focus(); cmd('formatBlock', e.target.value); e.target.value = ''; onChange?.(); } },
    h('option', { value: '' }, 'Style'), h('option', { value: 'P' }, 'Normal'), h('option', { value: 'H2' }, 'Heading'), h('option', { value: 'H3' }, 'Sub-heading'), h('option', { value: 'BLOCKQUOTE' }, 'Quote'));
  const toolbar = h('div', { class: 'editor-toolbar' },
    heading,
    h('span', { class: 'sep' }),
    btn(h('b', null, 'B'), 'Bold', () => cmd('bold')),
    btn(h('i', null, 'I'), 'Italic', () => cmd('italic')),
    btn(h('u', null, 'U'), 'Underline', () => cmd('underline')),
    h('span', { class: 'sep' }),
    btn('• List', 'Bullet list', () => cmd('insertUnorderedList')),
    btn('1. List', 'Numbered list', () => cmd('insertOrderedList')),
    btn('Table', 'Insert table (3 columns)', () => cmd('insertHTML', '<table><tbody><tr><th>Column 1</th><th>Column 2</th><th>Column 3</th></tr><tr><td></td><td></td><td></td></tr><tr><td></td><td></td><td></td></tr></tbody></table><p></p>')),
    btn('+ Row', 'Add a row to the table you are in', () => addRow()),
    btn('—', 'Line', () => cmd('insertHorizontalRule')),
    h('span', { class: 'sep' }),
    btn(icon('undo'), 'Undo', () => cmd('undo')),
    btn(icon('redo'), 'Redo', () => cmd('redo')),
    btn('Clear format', 'Clear formatting', () => cmd('removeFormat')));

  function addRow() {
    const sel = window.getSelection();
    const tr = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('tr');
    if (!tr || !paper.contains(tr)) return;
    const copy = tr.cloneNode(true);
    copy.querySelectorAll('th').forEach((th) => { const td = document.createElement('td'); th.replaceWith(td); });
    copy.querySelectorAll('td').forEach((td) => (td.textContent = ''));
    tr.after(copy);
  }

  // Paste as clean text (avoids messy formatting from other apps)
  paper.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    cmd('insertText', text);
  });
  paper.addEventListener('input', () => onChange?.());

  const wrap = h('div', null, toolbar, h('div', { class: 'paper-bg' }, paper));
  return { el: wrap, getHtml: () => paper.innerHTML, setHtml: (x) => { paper.innerHTML = x; onChange?.(); }, focus: () => paper.focus(), paper };
}

// Read-only document view with company letterhead (used for viewing, printing and Word download).
export function docView(report, company = 'RichNation Global Limited') {
  return h('div', { class: 'doc-view', id: 'doc-view' },
    h('div', { class: 'doc-letterhead' },
      h('div', null, h('div', { class: 'co' }, 'Rich', h('b', null, 'Nation'), ' Global Limited'), h('div', { style: { fontSize: '9.5pt', color: '#555' } }, 'Staff Report')),
      h('img', { src: '/img/logo-full.webp', alt: 'RichNation Global Ltd', style: { height: '64px', width: 'auto', borderRadius: '6px' } })),
    h('h2', { style: { borderBottom: 0, fontSize: '16pt', margin: '0 0 10px' } }, report.title || `${cap(report.type)} report — ${report.period}`),
    h('div', { class: 'doc-meta' },
      h('div', null, 'Staff name'), h('div', null, report.full_name || ''),
      h('div', null, 'Staff ID'), h('div', null, report.staff_no || ''),
      h('div', null, 'Position'), h('div', null, report.position_title || '—'),
      h('div', null, 'Department'), h('div', null, report.department_name || '—'),
      h('div', null, 'Report type'), h('div', null, cap(report.type)),
      h('div', null, 'Period'), h('div', null, report.period),
      h('div', null, 'Submitted'), h('div', null, report.submitted_at ? fmtDate(report.submitted_at, true) : 'Not submitted (draft)')),
    h('div', { html: report.content_html || '<p><i>Empty report.</i></p>' }));
}

// Download as a Word document (.doc opens in Microsoft Word, Google Docs and WPS).
export function downloadWord(report) {
  const node = docView(report);
  node.querySelector('img')?.remove();
  const style = `body{font-family:Calibri,Arial,sans-serif;font-size:11.5pt;line-height:1.5}h2{font-size:13.5pt;border-bottom:2px solid #FD5A02;padding-bottom:3px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:5px 7px;vertical-align:top}th{background:#f2f2f2}
.co{font-weight:800;font-size:15pt}.co b{color:#FD5A02}.doc-letterhead{border-bottom:3px solid #FD5A02;padding-bottom:8px;margin-bottom:14px}
.doc-meta div{display:inline-block;width:48%}`;
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>Report</title><style>${style}</style></head><body>${node.innerHTML}</body></html>`;
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `RichNation-${report.type}-report-${report.period}.doc` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
