// ================= Languages: English, Pidgin, Yoruba, Igbo, Hausa, French, Spanish, Portuguese, Ibibio =================
// The page is written in English. When a visitor picks another language, each piece of text that has a translation
// is swapped in place (and put back when they return to English). Translations: a starter file per language (/data/i18n-<code>-*.json, loaded only when that language is picked)
// plus the team's own wording from Admin > Website > Languages (site/i18n). A language is offered only when it is
// switched on there; Ibibio stays off until a native speaker has filled it in.
(function(){
const NOI18N=/[?&](admin|edit)(=|&|$)/.test(location.search)||/\/admin(\/|$)/.test(location.pathname);
const LANGS=[['en','English','EN'],['pcm','Pidgin','PCM'],['yo','Yorùbá','YO'],['ig','Igbo','IG'],['ha','Hausa','HA'],['fr','Français','FR'],['es','Español','ES'],['pt','Português','PT'],['ibb','Ibibio','IBB']];
const SKIP='script,style,noscript,textarea,input,select,code,[data-noi18n],#lng,[contenteditable=""],[contenteditable=true]';
const norm=t=>String(t||'').replace(/\s+/g,' ').trim();
const SEEDS={pcm:'/data/i18n-pcm-d01daba7.json',yo:'/data/i18n-yo-cee546a6.json',ig:'/data/i18n-ig-c04e9162.json',ha:'/data/i18n-ha-99049ac7.json',fr:'/data/i18n-fr-605de245.json',es:'/data/i18n-es-563f45bf.json',pt:'/data/i18n-pt-f5a95b91.json'};const SEED={};let LANG='en',DICT={},ORIG=new WeakMap(),SET=new WeakMap(),MO=null,Q=new Set(),RAF=0;
const COLLECT=/[?&]i18n=collect/.test(location.search);let SEEN=null;
function seen(t){if(!COLLECT||!/[A-Za-z]{2}/.test(t)||t.length>300)return;if(!SEEN){try{SEEN=new Set(JSON.parse(localStorage.getItem('ub_i18n_seen')||'[]'))}catch(_){SEEN=new Set()}}if(SEEN.has(t)||SEEN.size>=3000)return;SEEN.add(t);clearTimeout(seen.t);seen.t=setTimeout(()=>{try{localStorage.setItem('ub_i18n_seen',JSON.stringify([...SEEN]))}catch(_){}},800)}
function conf(){const I=(typeof S!=='undefined'&&S&&S.i18n)||{},o={};LANGS.forEach(([k])=>{o[k]=I[k]||{}});return o}
async function seed(l){if(!SEEDS[l])return{};if(SEED[l])return SEED[l];try{const r=await fetch(SEEDS[l]);if(r.ok)SEED[l]=await r.json();return SEED[l]||{}}catch(_){return{}}}
function dictFor(l){const d={};if(SEED[l])Object.assign(d,SEED[l]);const st=(conf()[l]||{}).strings||{};for(const k in st){const x=st[k]||{},en=norm(x.en),tr=norm(x.tr);if(en&&tr)d[en]=tr;else if(en&&x.off)delete d[en]}return d}
function offered(){const C=conf();return LANGS.filter(([k])=>k==='en'||(SEEDS[k]?C[k].enabled!==false:C[k].enabled===true&&Object.values(C[k].strings||{}).some(x=>x&&x.tr)))}
// one text node: show the translation if there is one, otherwise the original English
function doNode(n){const p=n.parentElement;if(!p||p.closest(SKIP))return;let en=ORIG.get(n);
if(en!==undefined&&n.nodeValue!==SET.get(n)){ORIG.delete(n);SET.delete(n);en=undefined}// the page changed this text itself
if(en===undefined)en=n.nodeValue;const key=norm(en);if(!key)return;if(LANG==='en'){seen(key);if(ORIG.has(n)){const v=ORIG.get(n);ORIG.delete(n);SET.delete(n);if(n.nodeValue!==v)n.nodeValue=v}return}
const tr=DICT[key];if(tr){const v=en.replace(key,tr);ORIG.set(n,en);SET.set(n,v);if(n.nodeValue!==v)n.nodeValue=v}else if(ORIG.has(n)){const v=ORIG.get(n);ORIG.delete(n);SET.delete(n);if(n.nodeValue!==v)n.nodeValue=v}}
function walk(root){if(!root)return;if(root.nodeType===3){doNode(root);return}if(root.nodeType!==1||root.closest&&root.closest(SKIP))return;const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode()))doNode(n);
if(LANG!=='en')root.querySelectorAll&&root.querySelectorAll('[placeholder]').forEach(e=>{if(e.closest('#lng,[data-noi18n]'))return;const o=e.dataset.i18nPh||e.getAttribute('placeholder'),t=DICT[norm(o)];if(t){e.dataset.i18nPh=o;e.setAttribute('placeholder',t)}});
else root.querySelectorAll&&root.querySelectorAll('[data-i18n-ph]').forEach(e=>{e.setAttribute('placeholder',e.dataset.i18nPh);delete e.dataset.i18nPh})}
function flush(){RAF=0;const L=[...Q];Q.clear();L.forEach(walk)}
function watch(){if(MO||(!COLLECT&&LANG==='en'))return;MO=new MutationObserver(ms=>{for(const m of ms){if(m.type==='characterData')Q.add(m.target);else m.addedNodes.forEach(x=>Q.add(x))}if(!RAF)RAF=requestAnimationFrame(flush)});MO.observe(document.body,{subtree:true,childList:true,characterData:true})}
async function setLang(l,save){if(!offered().some(x=>x[0]===l))l='en';await seed(l);LANG=l;DICT=l==='en'?{}:dictFor(l);document.documentElement.lang=l==='en'?'en':l;if(save){try{localStorage.setItem('ub_lang',l)}catch(_){}}walk(document.body);watch();btn()}
function btn(){const w=document.getElementById('lng');if(!w)return;const o=offered();w.hidden=o.length<2;const cur=LANGS.find(x=>x[0]===LANG)||LANGS[0];w.querySelector('.lngc').textContent=cur[2];
w.querySelector('.lngm').innerHTML=o.map(x=>'<li><button type="button" role="menuitemradio" aria-checked="'+(x[0]===LANG)+'" data-l="'+x[0]+'" lang="'+x[0]+'">'+x[1]+'</button></li>').join('')}
function wire(){const w=document.getElementById('lng');if(!w||w.dataset.on)return;w.dataset.on=1;const b=w.querySelector('.lngb'),m=w.querySelector('.lngm');
const close=()=>{m.hidden=true;b.setAttribute('aria-expanded','false')};b.onclick=e=>{e.stopPropagation();const o=m.hidden;m.hidden=!o;b.setAttribute('aria-expanded',String(o));if(o){const f=m.querySelector('[aria-checked=true]');if(f)f.focus()}};
m.onclick=e=>{const x=e.target.closest('[data-l]');if(!x)return;setLang(x.dataset.l,true);close();b.focus()};document.addEventListener('click',e=>{if(!w.contains(e.target))close()});w.addEventListener('keydown',e=>{if(e.key==='Escape'){close();b.focus()}})}
function start(){if(NOI18N){const w=document.getElementById('lng');if(w)w.hidden=true;return}wire();let l='en';try{l=localStorage.getItem('ub_lang')||'en'}catch(_){}
const q=/[?&]lang=(en|pcm|yo|ig|ha|fr|es|pt|ibb)\b/.exec(location.search);if(q)l=q[1];setLang(l,!!q)}
window.ubLang=()=>LANG;
(window.ubNewPages=window.ubNewPages||[]).push(start);
if(document.readyState!=='loading')start();else document.addEventListener('DOMContentLoaded',start);
})();
