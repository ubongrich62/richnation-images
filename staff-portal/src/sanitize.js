// Cleans report / policy HTML on the server so nothing dangerous can be stored.
// Uses Cloudflare's built-in HTMLRewriter. Only simple "Word-style" formatting survives.

const ALLOWED = new Set([
  'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'h1', 'h2', 'h3', 'h4',
  'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'span', 'div',
]);
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math',
  'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base', 'title', 'head', 'frame', 'frameset',
]);
const KEEP_ATTRS = { td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] };

export async function sanitizeHtml(html, maxLen = 200_000) {
  if (typeof html !== 'string') return '';
  if (html.length > maxLen) html = html.slice(0, maxLen);
  const rewriter = new HTMLRewriter()
    .on('*', {
      element(el) {
        const tag = el.tagName.toLowerCase();
        if (DROP_WITH_CONTENT.has(tag)) {
          el.remove();
          return;
        }
        if (!ALLOWED.has(tag)) {
          el.removeAndKeepContent();
          return;
        }
        const keep = KEEP_ATTRS[tag] || [];
        const names = [...el.attributes].map(([n]) => n);
        for (const name of names) {
          if (!keep.includes(name.toLowerCase())) {
            el.removeAttribute(name);
          } else {
            const v = el.getAttribute(name);
            if (!/^\d{1,2}$/.test(v || '')) el.removeAttribute(name);
          }
        }
      },
      comments(c) {
        c.remove();
      },
    })
    .onDocument({
      comments(c) {
        c.remove();
      },
      doctype() {},
    });
  const out = await rewriter
    .transform(new Response(html, { headers: { 'content-type': 'text/html' } }))
    .text();
  return out.trim();
}

// Plain text version (used for the chatbot and search).
export function htmlToText(html) {
  return String(html || '')
    .replace(/<(br|\/p|\/h\d|\/li|\/tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
