/* App updates: the page knows its own build (meta ub-build). It checks /version.json when the app comes back to the
   screen and every 30 minutes. A newer build shows an "Update ready" card with what is new; KIND_AUTO pages also update by
   themselves when the app comes back after 30 minutes away and nothing is being typed. After updating, "What's new" shows once. */
(function(){
var KIND='admin',AUTO=false,meta=document.querySelector('meta[name="ub-build"]'),B=meta?meta.content:'',ss=function(){try{return sessionStorage}catch(e){return null}}();
if(!B||!window.fetch||/[?&](edit|stylepreview)\b/.test(location.search))return;
var css=document.createElement('style');css.textContent='#upc{position:fixed;left:12px;right:12px;top:calc(12px + env(safe-area-inset-top,0px));z-index:2147482500;max-width:520px;margin:0 auto;background:#111;color:#fff;border:1px solid rgba(245,130,32,.6);border-radius:18px;box-shadow:0 18px 50px rgba(0,0,0,.45);padding:16px 16px 14px;font:500 .92rem/1.5 Manrope,system-ui,sans-serif;animation:upIn .45s cubic-bezier(.2,.9,.25,1.1) both}#upc .t{display:flex;gap:12px;align-items:center}#upc .ic{width:40px;height:40px;border-radius:12px;background:#F58220;display:grid;place-items:center;flex:none}#upc .ic svg{animation:upSpin 2.4s linear infinite}#upc h3{margin:0;font:800 1rem Manrope,system-ui,sans-serif;color:#fff}#upc p{margin:2px 0 0;color:#d6d6d6}#upc ul{margin:10px 0 0;padding-left:20px;color:#eee}#upc li{margin:3px 0}#upc .r{display:flex;gap:8px;margin-top:12px}#upc button{flex:1 1 auto;min-height:42px;border-radius:999px;border:1.5px solid #F58220;background:transparent;color:#fff;font:700 .88rem Manrope,system-ui,sans-serif;padding:8px 16px;cursor:pointer}#upc button.p{background:#F58220;color:#111}#upc button:focus-visible{outline:3px solid #fff;outline-offset:2px}@keyframes upIn{from{transform:translateY(-24px);opacity:0}to{transform:none;opacity:1}}@keyframes upSpin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){#upc,#upc .ic svg{animation:none}}body.editing #upc{display:none}';
document.head.appendChild(css);
var e=function(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var icon='<span class="ic" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#111" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg></span>';
function card(h3,p,notes,btns,onClick){var o=document.getElementById('upc');if(o)o.remove();var c=document.createElement('div');c.id='upc';c.setAttribute('role','dialog');c.setAttribute('aria-label',h3);
 c.innerHTML='<div class="t">'+icon+'<div><h3>'+e(h3)+'</h3><p>'+e(p)+'</p></div></div>'+(notes&&notes.length?'<ul>'+notes.slice(0,5).map(function(n){return'<li>'+e(n)+'</li>'}).join('')+'</ul>':'')+'<div class="r">'+btns+'</div>';
 c.addEventListener('click',function(ev){var b=ev.target.closest('button');if(b)onClick(b.dataset.u,c)});document.body.appendChild(c);return c}
function typing(){var a=document.activeElement;return !!(a&&(/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)||a.isContentEditable))||!!document.querySelector('.mdl,#bkm:not([hidden]),dialog[open]')}
function apply(x){try{ss&&ss.setItem('ub_updated_'+KIND,JSON.stringify(x.notes||[]))}catch(_){}location.reload()}
var shown='',later=0,hiddenAt=0,checking=false;
function ready(x){if(document.getElementById('upc')||shown===x.v&&Date.now()<later)return;
 if(AUTO&&!/[?&]admin\b/.test(location.search)&&hiddenAt&&Date.now()-hiddenAt>30*6e4&&!typing()){apply(x);return}
 shown=x.v;card('Update ready','A new version of the app is ready. It takes a second.',x.notes,'<button type="button" class="p" data-u="go">Update now</button><button type="button" data-u="later">Later</button>',function(a,c){if(a==='go')apply(x);else{later=Date.now()+60*6e4;c.remove()}})}
function check(){if(checking||document.hidden)return;checking=true;fetch('/version.json?t='+Date.now(),{cache:'no-store'}).then(function(r){return r.ok?r.json():null}).then(function(j){checking=false;var x=j&&j[KIND];if(x&&x.v&&x.v!==B)ready(x);hiddenAt=0}).catch(function(){checking=false})}
document.addEventListener('visibilitychange',function(){if(document.hidden)hiddenAt=Date.now();else check()});
setInterval(check,30*6e4);setTimeout(check,15000);
// after an update: show what is new once
var done=null;try{done=ss&&ss.getItem('ub_updated_'+KIND);if(done)ss.removeItem('ub_updated_'+KIND)}catch(_){}
if(done){var notes=[];try{notes=JSON.parse(done)}catch(_){}setTimeout(function(){var c=card('App updated',notes.length?'You are on the newest version. What is new:':'You are on the newest version.',notes,'<button type="button" class="p" data-u="ok">OK</button>',function(a,c){c.remove()});setTimeout(function(){if(c.isConnected)c.remove()},12000)},2600)}
})();
