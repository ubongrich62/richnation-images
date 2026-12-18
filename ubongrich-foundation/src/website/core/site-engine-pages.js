// ================= SITE ENGINE: everything the admin can switch on or change =================
const PAGE_IDS=['home','about','mission','focus','initiatives','founder','outreach','impact','stories','involved','donate','faq','transparency','safeguarding','contact','privacy','terms','cookies','thanks','books','map','proof','volunteer','partner','verify','listen'];
let STATS=null;
const mk=(t,c,h)=>{const e=document.createElement(t);if(c)e.className=c;if(h!=null)e.innerHTML=h;return e};
const hrefOf=u=>{u=String(u||'').trim();if(!u)return'';if(PAGE_IDS.includes(u))return'#'+u;if(/^#[a-z0-9-]+$/.test(u))return u;if(/^(https:\/\/|mailto:|tel:)/.test(u))return u;return''};
const extA=h=>/^https:/.test(h)?' target="_blank" rel="noopener"':'';
const paras=t=>String(t||'').split(/\n{2,}/).filter(x=>x.trim()).map(x=>'<p>'+dE(x).replace(/\n/g,'<br>')+'</p>').join('');
const lns=t=>String(t||'').split('\n').map(x=>x.trim()).filter(Boolean);
const mImg=(v,alt,cls)=>{const i=document.createElement('img');i.alt=alt||'';i.loading='lazy';if(cls)i.className=cls;resolveSrc(v).then(u=>{if(u)mSrc(i,u);else i.remove()});return i};
const ytId=u=>{const m=String(u||'').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/);return m?m[1]:''};
const withAuto=(src,ap)=>{if(!ap)return src;return src+(src.includes('?')?'&':'?')+(src.includes('youtube')?'autoplay=1&rel=0&modestbranding=1':src.includes('vimeo')?'autoplay=1':'autoplay=true')};
function playerEl(url,o){o=o||{};const e=embed(url);if(!e)return null;let x;if(e.t==='i'){x=document.createElement('iframe');x.src=withAuto(e.s,o.auto);x.allowFullscreen=true;x.title=o.title||'Video';x.setAttribute('allow','autoplay; encrypted-media; picture-in-picture; fullscreen');x.referrerPolicy='strict-origin-when-cross-origin'}else{x=document.createElement('video');x.src=e.s;x.controls=true;x.playsInline=true;x.preload='metadata';if(o.loop)x.loop=true;if(o.auto){x.autoplay=true;x.muted=true}}return x}
