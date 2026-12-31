// Serves the website files that scripts/build-static.mjs packed into the Worker.
import { FILES, HEADER_RULES } from './static-files.js';

const cache = new Map();
function bytes(path) {
  if (!cache.has(path)) cache.set(path, Uint8Array.from(atob(FILES[path].b64), (c) => c.charCodeAt(0)));
  return cache.get(path);
}

function matches(pattern, path) {
  if (pattern.endsWith('*')) return path.startsWith(pattern.slice(0, -1));
  return pattern === path;
}

export function serveStatic(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  let path = decodeURIComponent(url.pathname);
  // The Management site always lives at /manage/ (with the slash, so its app and links work).
  if (path === '/manage' || path === '/manage/index.html') return Response.redirect(url.origin + '/manage/' + url.search, 301);
  // The Staff app lives at /staff/ (the same page as /, so older links keep working).
  if (path === '/staff' || path === '/staff/index.html') return Response.redirect(url.origin + '/staff/' + url.search, 301);
  if (path === '/staff/') path = '/';
  if (path.endsWith('/')) path += 'index.html';
  let file = FILES[path];
  // Single-page app: unknown addresses without a file extension show the main page (or the Management page under /manage/).
  if (!file && !/\.[a-z0-9]+$/i.test(path)) { path = path.startsWith('/manage/') ? '/manage/index.html' : '/index.html'; file = FILES[path]; }
  if (!file) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });

  const headers = new Headers({ 'content-type': file.type, etag: file.etag });
  for (const rule of HEADER_RULES) if (matches(rule.pattern, path)) for (const [k, v] of Object.entries(rule.headers)) headers.set(k, v);
  if (!headers.has('cache-control')) headers.set('cache-control', path.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600');
  if (request.headers.get('if-none-match') === file.etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : bytes(path), { headers });
}
