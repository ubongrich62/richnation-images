// ================= CMS: content overrides, settings, videos =================
let S={text:{},img:{},videos:{},settings:{}};
const T_SEL='h1,h2,h3,p,li,summary,figcaption,dt,dd,cite,small,button,a.btn,nav a,.fl a,.eyebrow,.ph span,label';
const T_SKIP='[data-noedit],.thm,.thmb,#story-list,#vids,.hp,.pre,.burger,#cd,#gs,#cs,#status,#acctName,#bank,#acct,#copy,.admin-ui,script,style';
const hs=x=>{let h=5381;for(let i=0;i<x.length;i++)h=((h<<5)+h+x.charCodeAt(i))|0;return(h>>>0).toString(36)};
const vOf=el=>{const w=el.closest('[id^="v-"]');return w?w.id.slice(2):'shell'};
function collect(){const out=[],seen={};document.querySelectorAll(T_SEL).forEach(el=>{if(el.closest(T_SKIP)||el.querySelector(T_SEL))return;const b=vOf(el)+'_'+hs(el.innerHTML.trim());seen[b]=(seen[b]||0)+1;el._k=b+'_'+(seen[b]-1);el._o=el.innerHTML;out.push(el)});return out}
function collectImgs(){const out=[],seen={};document.querySelectorAll('img').forEach(im=>{if(im.closest('#story-list,#vids,.admin-ui'))return;const b=vOf(im)+'_'+hs((im.getAttribute('alt')||'')+'|'+(im.className||'')),n=seen[b]=(seen[b]||0)+1;im._k=b+'_'+(n-1);im._o=im.getAttribute('src');out.push(im)});return out}
const EL=collect(),IM=collectImgs();
function clean(h){const t=document.createElement('template');t.innerHTML=h;t.content.querySelectorAll('*').forEach(n=>{if(!/^(B|STRONG|I|EM|BR|A|SPAN|U)$/.test(n.tagName)){n.replaceWith(...n.childNodes);return}[...n.attributes].forEach(a=>{const ok=n.tagName==='A'&&((a.name==='href'&&/^(https?:|mailto:|tel:|#)/i.test(a.value))||a.name==='target'||a.name==='rel');if(!ok)n.removeAttribute(a.name)})});return t.innerHTML}
function embed(u){let m;u=String(u||'').trim();
if(m=u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/))return{t:'i',s:'https://www.youtube-nocookie.com/embed/'+m[1]};
if(m=u.match(/vimeo\.com\/(?:video\/)?(\d+)/))return{t:'i',s:'https://player.vimeo.com/video/'+m[1]};
if(/^https:\/\/(www\.|m\.)?(facebook\.com|fb\.watch)\//.test(u))return{t:'i',s:'https://www.facebook.com/plugins/video.php?show_text=false&href='+encodeURIComponent(u)};
if(/^https:\/\/.+\.(mp4|webm|ogg)(\?.*)?$/i.test(u))return{t:'v',s:u};return null}
const MCACHE={};const IDB=(()=>{let p=null;const open=()=>p=p||new Promise((res,rej)=>{const r=indexedDB.open('ubong',1);r.onupgradeneeded=()=>r.result.createObjectStore('m');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
const tx=(m,fn)=>open().then(db=>new Promise((res,rej)=>{const t=db.transaction('m',m),q=fn(t.objectStore('m'));t.oncomplete=()=>res(q.result);t.onerror=()=>rej(t.error)}));
return{get:k=>tx('readonly',s=>s.get(k)).catch(()=>undefined),set:(k,v)=>tx('readwrite',s=>s.put(v,k)).catch(()=>{})}})();
async function resolveSrc(v){v=v||'';if(/^https:\/\//.test(v))return v;if(v.startsWith('media:')){const id=v.slice(6);if(MCACHE[id])return MCACHE[id];try{const c=localStorage.getItem('ubong_m_'+id);if(c)return MCACHE[id]=c}catch(_){}try{const c2=await IDB.get(id);if(typeof c2==='string'&&c2)return MCACHE[id]=c2}catch(_){}const cu=await cfMedia(id);if(cu!==null)return MCACHE[id]=cu;try{const d=await fb();const x=await FS.get(FS.ref(d,'media/'+id));const xv=x.exists()?x.val():null,u=xv?(xv.data||(xv.r2?CFAPI+'/api/media/'+encodeURIComponent(id):'')):'';if(u){MCACHE[id]=u;IDB.set(id,u)}return u}catch(_){return ''}}return ''}
function applyText(){EL.forEach(el=>{const v=S.text&&S.text[el._k];if(typeof v==='string'){el.innerHTML=clean(v);el._ap=1}else if(el._ap){el.innerHTML=el._o;el._ap=0}})}
function renderVideos(){document.querySelectorAll('.vidbox').forEach(e=>e.remove());
Object.entries(S.videos||{}).map(([id,v])=>({id,...v})).sort((a,b)=>(a.order||0)-(b.order||0)).forEach(v=>{const view=document.getElementById('v-'+v.page),e=embed(v.url);if(!view||!e)return;
let box=view.querySelector('.vidbox');if(!box){box=document.createElement('section');box.className='vidbox';box.setAttribute('data-noedit','');const w=document.createElement('div');w.className='wrap';box.append(w);view.append(box)}
const w=document.createElement('div');w.className='vid';if(v.title){const h=document.createElement('h3');h.textContent=v.title;w.append(h)}
const f=document.createElement('div');f.className='vwrap';
if(e.t==='i'){const i=document.createElement('iframe');i.src=e.s;i.loading='lazy';i.allowFullscreen=true;i.title=v.title||'Video';i.referrerPolicy='strict-origin-when-cross-origin';i.setAttribute('allow','encrypted-media; picture-in-picture; fullscreen');f.append(i)}else{const m=document.createElement('video');m.src=e.s;m.controls=true;m.preload='metadata';f.append(m)}
w.append(f);box.firstChild.append(w)})}
const DEF={email:'info@ubongrichfoundation.com',phone:'+234 813 289 0774'};
function swapAll(a,b){const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),ns=[];while(w.nextNode())ns.push(w.currentNode);ns.forEach(n=>{if(n.parentNode&&n.parentNode.closest&&n.parentNode.closest('script,style'))return;if(n.nodeValue.includes(a))n.nodeValue=n.nodeValue.split(a).join(b)});document.querySelectorAll('a[href]').forEach(l=>{const h=l.getAttribute('href');if(h&&h.includes(a))l.setAttribute('href',h.split(a).join(b))})}
function updateCd(){const O=S.outreach||{},st=O.start||(S.settings&&S.settings.outreachStart)||'2027-01-06',en=O.end||(S.settings&&S.settings.outreachEnd)||'2027-01-09';const a=new Date(st+'T00:00:00+01:00'),z=new Date(new Date(en+'T00:00:00+01:00').getTime()+864e5),n=new Date(),d=Math.ceil((a-n)/864e5),c=$('#cd');if(c)c.textContent=isNaN(a)?'':n<a?d+(d===1?' day':' days')+' to go':n<z?'Happening now':''}
function applySettings(){const s=S.settings||{};
if(s.email&&s.email!==DEF.email)swapAll(DEF.email,s.email);
if(s.phone&&s.phone!==DEF.phone){swapAll(DEF.phone,s.phone);const g=s.phone.replace(/\D/g,'');document.querySelectorAll('a[href^="tel:"]').forEach(a=>a.href='tel:+'+g);document.querySelectorAll('a[href^="https://wa.me/"]').forEach(a=>a.href='https://wa.me/'+g)}
if(s.acctName)$('#acctName').textContent=s.acctName;if(s.bank)$('#bank').textContent=s.bank;if(s.acct)$('#acct').textContent=s.acct;
if(s.heroLine1||s.heroLine2){const h=$('.hero h1');h.innerHTML='';[s.heroLine1,s.heroLine2].filter(Boolean).forEach(t=>{const a=document.createElement('span'),b=document.createElement('span');a.className='ln';b.textContent=t;a.append(b);h.append(a)})}
const so=$('#social');so.innerHTML='';[['facebook','Facebook'],['x','X'],['instagram','Instagram'],['youtube','YouTube'],['tiktok','TikTok']].forEach(([k,n])=>{if(/^https:\/\//.test(s[k]||'')){const li=document.createElement('li'),a=document.createElement('a');a.href=s[k];a.textContent=n;a.target='_blank';a.rel='noopener';li.append(a);so.append(li)}});
if((s.defaultTheme==='light'||s.defaultTheme==='dark')&&!SAVED){THEME=s.defaultTheme;applyTheme()}
updateCd()}
// Pictures from /api/media get a srcset, so phones download a small WebP copy (160-1280 px) instead of the full upload.
const MW=[160,320,480,640,960,1280];function mSrc(im,u){if(/\/api\/media\/[A-Za-z0-9_-]+$/.test(u)){const z='(max-width:700px) 100vw, 50vw';im.sizes=im.dataset.sz||(im.loading==='lazy'?'auto, '+z:z);im.srcset=MW.map(w=>u+'?w='+w+' '+w+'w').join(', ');im._ms=1}else if(im._ms){im.removeAttribute('srcset');im.removeAttribute('sizes');im._ms=0}im.src=u}
async function setImg(im,v){im._ap=1;const u=await resolveSrc(v);if(u)mSrc(im,u)}
async function loadSite(d,raw){if(raw===undefined){siteReveal();return}
const js=JSON.stringify(raw);let same=false;try{same=localStorage.getItem(SITE_CACHE)===js;localStorage.setItem(SITE_CACHE,js)}catch(_){}
if(same&&S._cached){siteReveal();return}
S=Object.assign({text:{},img:{},videos:{},settings:{}},raw);applyText();applySettings();IM.forEach(im=>{const v=S.img&&S.img[im._k];if(v){if(!im._ap)im.style.visibility='hidden';im._ap=1;setImg(im,v).finally(()=>{im.style.visibility=''})}else if(im._ap){im._ap=0;if(im._o)im.src=im._o}});applyEngine();siteReveal()}
updateCd();
