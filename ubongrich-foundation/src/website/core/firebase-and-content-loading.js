// FIREBASE Realtime Database. The web config is public by design; database rules protect the data.
const FIREBASE_CONFIG={apiKey:"AIzaSyAAL22wc-_wpQC0iZydXhLk4PgVxHnjsNo",authDomain:"ubongrich-foundation.firebaseapp.com",databaseURL:"https://ubongrich-foundation-default-rtdb.firebaseio.com",projectId:"ubongrich-foundation",storageBucket:"ubongrich-foundation.firebasestorage.app",messagingSenderId:"597245337677",appId:"1:597245337677:web:1ab4aafe2ce6df627a7c04"};
let db=null,FS=null,APP=null;
async function fb(){if(!FIREBASE_CONFIG)return null;if(db)return db;try{const B='https://www.gstatic.com/firebasejs/10.14.1/';const[a,f]=await Promise.all([import(B+'firebase-app.js'),import(B+'firebase-database.js')]);APP=a.getApps().length?a.getApp():a.initializeApp(FIREBASE_CONFIG);db=f.getDatabase(APP);FS=/[?&]admin(=|&|$)/.test(location.search)?wrapFS(f):f;return db}catch(_){return null}}
// ---- saving Firebase downloads: admin saves write a tiny "pubver" stamp; visitors download the content only when it changed
const PUB_KEY='ubong_pub3',PUB_RE=/^\/?(site|stories|impact)(\/|$)/;
// Visitors get the site content and uploaded pictures from Cloudflare (cached, no Firebase download). If that fails, the Firebase way below is used.
const CFAPI=(window.UBONG_API_BASE||'').replace(/\/$/,''),CF_ADM=/[?&]admin(=|&|$)/.test(location.search);let MOK=null;
async function cfContent(){const pre=!CFAPI&&window.__ubCP;window.__ubCP=null;const r=(pre&&await pre)||await fetch(CFAPI+'/api/content',{headers:{accept:'application/json'}});if(!r.ok||!/json/.test(r.headers.get('content-type')||''))throw 0;const j=await r.json();if(!j||typeof j!=='object'||!j.site||typeof j.site!=='object')throw 0;return j}
async function cfMedia(id){if(CF_ADM||MOK===false)return null;const u=CFAPI+'/api/media/'+encodeURIComponent(id);try{const r=await fetch(u+'?w=160');const t=r.headers.get('x-media');if(r.ok&&t==='ok'&&/^image\//.test(r.headers.get('content-type')||'')){MOK=true;return u}if(r.status===404&&t==='none'){MOK=true;return ''}}catch(_){}MOK=false;return null}
function refPath(r){try{return decodeURIComponent(new URL(r.toString()).pathname)}catch(_){return(r&&r.path)||''}}
function wrapFS(f){let t=null;const touch=ps=>{if(!ps.some(p=>PUB_RE.test(p)))return;clearTimeout(t);t=setTimeout(()=>f.set(f.ref(db,'pubver'),Date.now()).catch(()=>{}),300)};
return{...f,set:(r,v)=>f.set(r,v).then(x=>{touch([refPath(r)]);return x}),remove:r=>f.remove(r).then(x=>{touch([refPath(r)]);return x}),
update:(r,o)=>f.update(r,o).then(x=>{const b=refPath(r).replace(/\/$/,'');touch(Object.keys(o||{}).map(k=>b+'/'+k));return x}),
push:(r,v)=>{const x=f.push(r,v);if(v!==undefined)x.then(()=>touch([refPath(r)]),()=>{});return x}}}
async function pubData(d){let c=null,v=null;try{c=JSON.parse(localStorage.getItem(PUB_KEY)||'null')}catch(_){}
try{v=(await FS.get(FS.ref(d,'pubver'))).val()}catch(_){}
let site=null;try{site=JSON.parse(localStorage.getItem(SITE_CACHE)||'null')}catch(_){}
if(!ADMIN&&v!=null&&c&&c.v===v&&Date.now()-c.t<432e5&&site)return{site,stories:c.stories,impact:c.impact};
const g=async p=>{try{return(await FS.get(FS.ref(d,p))).val()}catch(_){return undefined}};
const[s2,st,im]=await Promise.all([g('site'),g('stories'),g('impact/stats')]);
if(s2!==undefined&&st!==undefined){try{localStorage.setItem(PUB_KEY,JSON.stringify({v,t:Date.now(),stories:st||{},impact:im||null}))}catch(_){}}
return{site:s2===undefined?undefined:(s2||{}),stories:st||{},impact:im||null}}
async function loadContent(){let P=null,d=null;if(!CF_ADM){try{const j=await cfContent();P={site:j.site,stories:j.stories||{},impact:j.impact||null};try{localStorage.setItem(PUB_KEY,JSON.stringify({v:j.v,t:Date.now(),stories:P.stories,impact:P.impact}))}catch(_){}}catch(_){P=null}}
if(!P){d=await fb();if(!d)return;P=await pubData(d)}await loadSite(d,P.site);
try{const L=Object.values(P.stories||{}).filter(x=>x&&x.published!==false).sort((a,b)=>+new Date(b.date)-+new Date(a.date));
const box=$('#story-list');if(L.length){$('#story-empty').hidden=true;L.forEach(x=>{const a=document.createElement('article');
if(x.imageUrl){const i=document.createElement('img');i.alt=x.imageAlt||'';i.loading='lazy';resolveSrc(x.imageUrl).then(u=>{if(u)mSrc(i,u);else i.remove()});a.append(i)}
const m=document.createElement('small'),dt=new Date(x.date);m.textContent=[x.category,isNaN(dt)?'':dt.toLocaleDateString('en-GB',{dateStyle:'long',timeZone:'UTC'})].filter(Boolean).join(' · ');
const h=document.createElement('h3');h.textContent=x.title||'';const p=document.createElement('p');p.textContent=x.intro||'';a.append(m,h,p);
if(/^https:\/\//.test(x.url||'')){const l=document.createElement('a');l.href=x.url;l.textContent='Read more';l.target='_blank';l.rel='noopener';a.append(l)}box.append(a)})}}catch(_){}
try{if(P.impact){const v=P.impact;let any=false;
['people','outreaches','communities','volunteers'].forEach(k=>{const n=Number(v[k]);if(n>0){any=true;const e=$('#i-'+k);e.dataset.n=n;cuNum(e,n)}});
}}catch(_){}}
loadContent().catch(()=>{}).finally(()=>siteReveal());

