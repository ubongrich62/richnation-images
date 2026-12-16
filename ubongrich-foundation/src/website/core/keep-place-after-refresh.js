// ================= keep your place after a refresh: page, scroll position, open book form and typed text =================
try{history.scrollRestoration='manual'}catch(_){}
function uiSave(v){try{if(v)sessionStorage.setItem('ubong_ui',JSON.stringify(v));else sessionStorage.removeItem('ubong_ui')}catch(_){}}
const FSKIP=/^(password|hidden|file|submit|button)$/;
function fKey(el){return el.id?'#'+el.id:el.name&&el.form&&el.form.id?el.form.id+'|'+el.name+(el.type==='radio'?'='+el.value:''):''}
function fStore(){try{return JSON.parse(sessionStorage.getItem('ubong_forms')||'{}')}catch(_){return{}}}
document.addEventListener('input',e=>{const el=e.target;if(!el.matches||!el.matches('main input,main textarea,main select,#bkm input,#bkm textarea,#bkm select')||FSKIP.test(el.type)||el.name==='website'||el.autocomplete==='cc-number')return;const k=fKey(el);if(!k)return;const st=fStore();st[k]=el.type==='checkbox'||el.type==='radio'?el.checked:el.value;try{sessionStorage.setItem('ubong_forms',JSON.stringify(st))}catch(_){}},true);
document.addEventListener('change',e=>{if(e.target.matches&&e.target.matches('input[type=radio],input[type=checkbox],select'))e.target.dispatchEvent(new Event('input',{bubbles:true}))},true);
document.addEventListener('reset',e=>{const st=fStore();e.target.querySelectorAll('input,textarea,select').forEach(el=>{delete st[fKey(el)]});try{sessionStorage.setItem('ubong_forms',JSON.stringify(st))}catch(_){}},true);
function fRestore(root){const st=fStore();(root||document).querySelectorAll('main input,main textarea,main select,#bkm input,#bkm textarea,#bkm select').forEach(el=>{if(FSKIP.test(el.type)||el.name==='website')return;const k=fKey(el);if(!k||!(k in st)||el.dataset.rst)return;el.dataset.rst='1';if(el.type==='checkbox'||el.type==='radio'){if(el.checked!==st[k]){el.checked=st[k];el.dispatchEvent(new Event('change',{bubbles:true}))}}else if(el.tagName==='SELECT'){if([...el.options].some(o=>o.value===st[k])&&el.value!==st[k]){el.value=st[k];el.dispatchEvent(new Event('change',{bubbles:true}))}}else if(!el.value||el.value===el.defaultValue){el.value=st[k];el.dispatchEvent(new Event('input',{bubbles:true}))}})}
let SCT=0,USERMOVED=false;addEventListener('scroll',()=>{clearTimeout(SCT);SCT=setTimeout(()=>{try{sessionStorage.setItem('ubong_scroll',JSON.stringify({h:location.hash,y:scrollY}))}catch(_){}},200)},{passive:true});
['wheel','touchmove','keydown','pointerdown'].forEach(ev=>addEventListener(ev,()=>{USERMOVED=true},{passive:true,once:true}));
(function(){let sc=null,ui=null;try{sc=JSON.parse(sessionStorage.getItem('ubong_scroll')||'null');ui=JSON.parse(sessionStorage.getItem('ubong_ui')||'null')}catch(_){}
const back=()=>{if(USERMOVED||!sc||sc.h!==location.hash||!sc.y)return;scrollTo(0,sc.y)};[60,400,1200,2500,4500].forEach(t=>setTimeout(back,t));
[300,1500,4000].forEach(t=>setTimeout(()=>fRestore(),t));
if(ui&&(ui.bk||ui.res)){let n=0;const tryOpen=()=>{if(!bkm.hidden)return;if(ui.res&&/^UBK-[0-9A-Z]{16}$/.test(ui.res)){bookResult(ui.res);return}const b=bookList().find(x=>x.id===ui.bk);if(b){bookForm(b);setTimeout(()=>fRestore(bkm),50);return}if(++n<30)setTimeout(tryOpen,400)};setTimeout(tryOpen,300)}})();
const H=$('#v-home'),V={},T0=document.title;document.querySelectorAll('main>div[id^="v-"]').forEach(e=>{if(e!==H)V[e.id.slice(2)]=e});
function route(first){const raw=location.hash.slice(1),h=raw.split('/')[0],v=V[h];if(h==='track')setTimeout(()=>trkRoute(raw.split('/')[1]||''),0);H.hidden=!!v;for(const k in V)V[k].hidden=k!==h;document.title=v?v.dataset.t+' | UbongRich Foundation':T0;
if(v){scrollTo(0,0)}else{const t=h&&document.getElementById(h);if(t)t.scrollIntoView();else if(!first)scrollTo(0,0)}}
addEventListener('hashchange',()=>route());route(true);
if(ADMIN)initAdmin();
if(/\/admin(\/|$)/.test(location.pathname))addEventListener('DOMContentLoaded',()=>{const d=document.createElement('div');d.style.cssText='position:fixed;top:0;left:0;right:0;z-index:99999;background:#b3261e;color:#fff;padding:14px 20px;font:600 15px sans-serif';d.innerHTML='Wrong folder: this is the <b>website</b> file, but it was uploaded into public/admin. Put it in <b>public</b>, and put the admin index.html in <b>public/admin</b>.';document.body.prepend(d)});
