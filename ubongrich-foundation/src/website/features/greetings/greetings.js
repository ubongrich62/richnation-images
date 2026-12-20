// ---- Greetings and seasons (site/greetings) and social media links (site/social), set by the team in Admin > Website.
// Uses the greet kit (features/greetings/greet-kit.js). The home banner sits under the hero; the pop-up shows once per occasion.
var gkTimer=0;
function gkNow(){return Date.now()}
function gkCur(){const G=S.greetings||{};if(G.on===false)return null;return gkPick(G.items,gkNow())}
// Social links: the list from Admin > Website > Social media, or the older links in Site settings.
function gkSoc(){const L=gkSocLinks(S.social&&S.social.links);if(L.length)return L;const s=S.settings||{};return['facebook','x','instagram','youtube','tiktok'].filter(k=>/^https:\/\//.test(s[k]||'')).map(k=>({net:k,url:s[k]}))}
function renderSocial(){const so=document.getElementById('social');if(!so)return;so.classList.add('gk-socf');so.innerHTML=gkSocLis(gkSoc(),20)}
function gkShare(g){const txt=g.title+(g.msg?' – '+String(g.msg).replace(/\*\*/g,'').split(/\n/)[0].slice(0,160):'')+' (UbongRich Foundation)',url=location.origin+'/';try{TRK&&TRK('greeting_share')}catch(_){}
if(navigator.share){navigator.share({title:g.title,text:txt,url}).catch(()=>{});return}open('https://wa.me/?text='+encodeURIComponent(txt+' '+url),'_blank','noopener')}
// "Get your free book" button, added to the greeting while a book is free for a special reason (Admin > Books > Free for a special reason).
function gkFreeBtn(){let L=[];try{L=typeof bookList==='function'?bookList().filter(b=>b.promoNow&&(b.softFree||b.audioFree)):[]}catch(_){}if(!L.length)return'';const one=L.length===1;return'<button type="button" class="gk-btn gk-free"'+(one?' data-bk="'+gkEsc(L[0].id)+'"':' data-gkfree')+'>'+(one?'Get your free book':'Get a free book')+'</button>'}
function gkWire(el,g){el.querySelectorAll('[data-gkfree]').forEach(b=>b.onclick=()=>{if(popOpen&&popOpen.contains(b))closePopup();location.hash='#books'});el.querySelectorAll('.gk-free[data-bk]').forEach(b=>b.addEventListener('click',()=>{try{TRK&&TRK('greeting_free_book')}catch(_){}if(popOpen&&popOpen.contains(b))closePopup()}));el.querySelectorAll('[data-gkshare]').forEach(b=>b.onclick=()=>gkShare(g));el.querySelectorAll('.gk-btn[href^="#"]').forEach(a=>a.addEventListener('click',()=>{if(popOpen&&popOpen.contains(a))closePopup()}))}
function renderGreetings(){clearTimeout(gkTimer);const g=gkCur(),fb=gkFreeBtn();
// The same banner on the home page (under the hero) and at the top of the Books page.
[['gkhome',{soc:gkSoc(),share:true,cls:'gk-ban'}],['gkbooks',{share:true,cls:'gk-ban gk-ban-sm'}]].forEach(([id,o])=>{const h=document.getElementById(id);if(!h)return;
if(g&&g.banner!==false&&(id!=='gkbooks'||g.books!==false)){const r=gkRange(g,gkNow())||[0],k=g.id+'|'+r[0]+'|'+JSON.stringify(g).length+'|'+gkSoc().length+'|'+fb;if(h.dataset.k!==k){h.innerHTML='<div class="wrap">'+gkCard(g,{...o,extra:fb})+'</div>';h.dataset.k=k;gkWire(h,g)}h.hidden=false}
else{h.hidden=true;h.innerHTML='';h.dataset.k=''}})
gkTimer=setTimeout(()=>{renderGreetings();if(!popOpen)runPopups()},60000)}
// Called by runPopups (features/popups/popups.js) once the cookie notice and opening screen are gone. Returns true when it will show.
function gkPopTry(){const g=gkCur();if(!g||!g.popup||['donate','thanks','listen','verify','partner','track'].includes(curPage()))return false;const r=gkRange(g,gkNow());if(!r)return false;const k='ub_gk_'+g.id+'_'+r[0];
try{if(localStorage.getItem(k))return false}catch(_){return false}
popTimers.push(setTimeout(()=>{if(popOpen)return;try{localStorage.setItem(k,'1')}catch(_){}
const ov=mk('div','popov dim gk-pop'),box=mk('div','popup an-zoom gk-popbox');ov.dataset.pos='center';box.style.width='min(540px,calc(100vw - 24px))';box.setAttribute('role','dialog');box.setAttribute('aria-label',g.title);box.innerHTML=gkCard(g,{soc:gkSoc(),share:true,extra:gkFreeBtn()});
const x=mk('button','px','&times;');x.type='button';x.setAttribute('aria-label','Close');x.onclick=closePopup;box.append(x);ov.onclick=e=>{if(e.target===ov)closePopup()};ov.append(box);document.body.append(ov);popOpen=ov;gkWire(box,g);try{TRK&&TRK('greeting_view')}catch(_){}},Math.max(0,Number(g.delay)||2)*1000));return true}
