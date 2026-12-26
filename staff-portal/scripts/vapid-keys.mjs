// Makes a new key pair for phone notifications (VAPID).
// Usage: node scripts/vapid-keys.mjs          -> prints the PUBLIC key only (safe to share / put in wrangler.toml)
//        node scripts/vapid-keys.mjs --env     -> prints both as KEY=value lines for a local .dev.vars file
// Put the private key into Cloudflare with: wrangler secret put VAPID_PRIVATE_KEY  (never into Git).
import { webcrypto as c } from 'node:crypto';
const k = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const pub = Buffer.from(await c.subtle.exportKey('raw', k.publicKey)).toString('base64url');
const { d } = await c.subtle.exportKey('jwk', k.privateKey);
if (process.argv.includes('--env')) console.log(`VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${d}`);
else if (process.argv.includes('--private-only')) process.stdout.write(d);
else console.log(pub);
