// ================= Google push notifications (Firebase Cloud Messaging) =================
const sha=async t=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t)))].map(b=>b.toString(16).padStart(2,'0')).join('');
async function vapidKey(){let k='';try{k=(await get(ref(rt,'site/push/vapidKey'))).val()||''}catch(_){}return k||localStorage.getItem('ubong_vapid')||'BFSJXyIU1WAwsguORV4rNgQryShkrK2UMTxJsL2SZyRclo1VAoYe72MYgTPH_AQrm_taU7f6_A9-z2ECoTddPS0'}
async function pushOn(vapid){if(!('serviceWorker' in navigator)||!('Notification' in window)||!('PushManager' in window))throw new Error('This browser cannot receive push notifications here. Use Chrome, Edge or Firefox. On iPhone or iPad: tap Share, Add to Home Screen, open the portal from the new icon, then try again.');
const M=await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js');if(!(await M.isSupported()))throw new Error('Push is not supported in this browser.');
const perm=await Notification.requestPermission();if(perm!=='granted')throw new Error('Notifications were blocked. Allow notifications for this site in the browser settings, then press the button again.');
const reg=await navigator.serviceWorker.register('/firebase-messaging-sw.js');await navigator.serviceWorker.ready;
const tok=await M.getToken(M.getMessaging(app),{vapidKey:vapid,serviceWorkerRegistration:reg});if(!tok)throw new Error('Google did not return a device token. Check the Web Push key.');
const id=(await sha(tok)).slice(0,40);let saved=false;
try{await setDoc(doc(fs,'pushTokens',id),{token:tok,uid:U.uid,email:U.email||'',device:navigator.userAgent.slice(0,180),createdAt:serverTimestamp()});saved=true}catch(_){}
if(RT){try{await set(ref(rt,'pushTokens/'+U.uid+'/'+id),{token:tok,createdAt:Date.now()});saved=true}catch(_){}}
if(!saved)throw new Error('This device could not be saved. Publish the updated firestore.rules and database.rules.json, then try again.');
localStorage.setItem('ubong_push_id',id);pushListen();return id}
async function pushOff(){const id=localStorage.getItem('ubong_push_id');try{const M=await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js');await M.deleteToken(M.getMessaging(app))}catch(_){}if(id){try{await deleteDoc(doc(fs,'pushTokens',id))}catch(_){}if(RT){try{await remove(ref(rt,'pushTokens/'+U.uid+'/'+id))}catch(_){}}}localStorage.removeItem('ubong_push_id')}
let PUSHL=false;async function pushListen(){if(PUSHL||!localStorage.getItem('ubong_push_id'))return;PUSHL=true;try{const M=await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js');if(!(await M.isSupported()))return;M.onMessage(M.getMessaging(app),m=>{const n=m.notification||{};toast((n.title||'New notification')+(n.body?': '+n.body:''));pollNotes()})}catch(_){}pushHeal()}
// The phone shows every alert itself now (also with the portal open); the open portal just refreshes its bell and counts.
if('serviceWorker' in navigator)navigator.serviceWorker.addEventListener('message',e=>{const d=e.data||{};if(d.type==='ub-push'&&d.admin&&U){try{pollNotes();chatCount();bookCount()}catch(_){}}});
// Keep alerts working for good: each time the portal opens, this phone checks its notification address. If it changed
// (browser or app update, cleared data), the new one replaces the old one; once a week the saved one is refreshed.
let PUSHH=false;async function pushHeal(){if(PUSHH)return;PUSHH=true;try{
const old=localStorage.getItem('ubong_push_id');if(!old||!('Notification' in window)||Notification.permission!=='granted'||!('serviceWorker' in navigator))return;
const M=await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging.js');if(!(await M.isSupported()))return;
const reg=await navigator.serviceWorker.register('/firebase-messaging-sw.js');await navigator.serviceWorker.ready;
const tok=await M.getToken(M.getMessaging(app),{vapidKey:await vapidKey(),serviceWorkerRegistration:reg});if(!tok)return;
const id=(await sha(tok)).slice(0,40),last=+localStorage.getItem('ubong_push_at')||0;
if(id===old&&Date.now()-last<7*864e5)return;
const rec={token:tok,uid:U.uid,email:U.email||'',device:navigator.userAgent.slice(0,180),createdAt:serverTimestamp()};let saved=false;
try{await setDoc(doc(fs,'pushTokens',id),rec);saved=true}catch(_){}
if(RT){try{await set(ref(rt,'pushTokens/'+U.uid+'/'+id),{token:tok,createdAt:Date.now()});saved=true}catch(_){}}
if(!saved)return;
if(id!==old){try{await deleteDoc(doc(fs,'pushTokens',old))}catch(_){}if(RT){try{await remove(ref(rt,'pushTokens/'+U.uid+'/'+old))}catch(_){}}}
localStorage.setItem('ubong_push_id',id);localStorage.setItem('ubong_push_at',String(Date.now()))}catch(_){}}
