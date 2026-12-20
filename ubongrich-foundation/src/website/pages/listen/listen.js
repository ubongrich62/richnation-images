// ================= Audiobook player (#listen): plays the chapters of a bought audiobook, remembers where the listener stopped =================
(function(){const KEYS='ub_listen_keys';let K=null,D=null,A=null,CI=0,SAVE=0;
const getKeys=()=>{try{return JSON.parse(localStorage.getItem(KEYS)||'[]')}catch(_){return[]}};
const putKey=k=>{try{const L=getKeys().filter(x=>x.ref!==k.ref);L.unshift(k);localStorage.setItem(KEYS,JSON.stringify(L.slice(0,10)))}catch(_){}};
// the link in the email: /?listen=UBK-...&t=KEY  ->  #listen (the key stays on this device, not in the address bar)
(function(){const q=new URLSearchParams(location.search),r=q.get('listen'),t=q.get('t');if(r&&t&&/^UBK-[0-9A-Z]{16}$/.test(r)&&/^[0-9A-Z]{32}$/.test(t)){putKey({ref:r,t});try{sessionStorage.setItem('ub_listen_now',r)}catch(_){}history.replaceState(null,'',location.pathname+'#listen');if(typeof route==='function')route()}})();
const IC={play:'<path d="M8 5v14l11-7z" fill="currentColor"/>',pause:'<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/>',back:'<path d="M11 17l-5-5 5-5M18 17l-5-5 5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',fwd:'<path d="M13 17l5-5-5-5M6 17l5-5-5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'};
const ic=k=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+IC[k]+'</svg>';
const tm=s=>{s=Math.max(0,Math.floor(+s||0));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return(h?h+':'+String(m).padStart(2,'0'):m)+':'+String(x).padStart(2,'0')};
const posKey=()=>'ub_listen_pos_'+K.ref;
const src=c=>API+'/api/books/audio?ref='+encodeURIComponent(K.ref)+'&t='+encodeURIComponent(K.t)+'&c='+encodeURIComponent(c.id);
function savePos(){if(!A||!D)return;try{localStorage.setItem(posKey(),JSON.stringify({c:D.chapters[CI].id,p:Math.floor(A.currentTime),r:A.playbackRate,done:(JSON.parse(localStorage.getItem(posKey())||'{}').done||[])}))}catch(_){}}
function markDone(id){try{const o=JSON.parse(localStorage.getItem(posKey())||'{}');o.done=[...new Set([...(o.done||[]),id])];localStorage.setItem(posKey(),JSON.stringify(o))}catch(_){}}
function noKey(msg){const box=$('#lsb');$('#lsh').textContent='Your audiobook';$('#lsa').textContent=msg||'Open the listening link from your email to start.';const L=getKeys().filter(x=>x.title);
box.innerHTML='<div class="np-empty"><h3>'+(L.length?'Your audiobooks on this device':'No audiobook opened yet')+'</h3>'+(L.length?'<p>'+L.map(x=>'<button type="button" class="btn ghost np-btn-sm" data-k="'+dE(x.ref)+'" style="margin:4px">'+dE(x.title)+'</button>').join('')+'</p>':'<p>After you buy the audiobook, tap <b>Start listening</b> in your email. The book is then saved on this device.</p>')+'<a class="btn" href="#books">Visit the book shop</a>'+
'<div class="ls-lost"><h4>Lost your listening link?</h4><p>Type the order reference from your receipt or thank-you screen (it starts with UBK-) and we will email your link again.</p><form id="lsre" novalidate><input id="lsrr" maxlength="20" placeholder="UBK-..." aria-label="Order reference" autocomplete="off"><button class="btn" type="submit">Email my link</button></form><small id="lsrm" aria-live="polite"></small></div></div>';
box.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>{try{sessionStorage.setItem('ub_listen_now',b.dataset.k)}catch(_){}D=null;render()})
const f=$('#lsre');if(f)f.onsubmit=async e=>{e.preventDefault();const v=$('#lsrr').value.trim().toUpperCase(),m=$('#lsrm'),go=f.querySelector('button');if(!/^UBK-[0-9A-Z]{16}$/.test(v)){m.textContent='Please type the full reference, for example UBK- followed by 16 letters and numbers.';$('#lsrr').focus();return}
go.disabled=true;m.textContent='Sending...';try{const r=await fetch(API+'/api/books/resend-email',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({reference:v})}),j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'The email could not be sent. Please try again.');m.textContent='Sent to '+j.sentTo+'. Open it and tap Start listening. Check the spam and promotions folders too.'}catch(err){m.textContent=err.message||'Could not connect. Please try again.'}go.disabled=false}}
function chapters(){const box=$('#lsc2');if(!box)return;let done=[];try{done=JSON.parse(localStorage.getItem(posKey())||'{}').done||[]}catch(_){}
box.innerHTML=D.chapters.map((c,i)=>'<li><button type="button" data-i="'+i+'"'+(i===CI?' aria-current="true"':'')+(done.includes(c.id)?' class="done"':'')+'><span class="n">'+(i+1)+'</span><span>'+dE(c.title)+'</span><small>'+(c.dur?tm(c.dur):'')+'</small></button></li>').join('');
box.querySelectorAll('[data-i]').forEach(b=>b.onclick=()=>{load(+b.dataset.i,0,true)})}
function load(i,pos,play){if(!D.chapters[i])return;CI=i;const c=D.chapters[i];A.src=src(c);$('#lsn').innerHTML='<small>Chapter '+(i+1)+' of '+D.chapters.length+'</small>'+dE(c.title);
const set=()=>{if(pos)A.currentTime=Math.min(pos,(A.duration||pos+1)-1);A.removeEventListener('loadedmetadata',set)};A.addEventListener('loadedmetadata',set);
if('mediaSession' in navigator){try{navigator.mediaSession.metadata=new MediaMetadata({title:c.title,artist:D.author||'UbongRich Foundation',album:D.title,artwork:[{src:'/img/app-icon-192-df8ede50.png',sizes:'192x192',type:'image/png'}]})}catch(_){}}
chapters();if(play)A.play().catch(()=>{});savePos()}
function ui(){const box=$('#lsb'),rate=(()=>{try{return JSON.parse(localStorage.getItem(posKey())||'{}').r||1}catch(_){return 1}})();
box.innerHTML='<div class="ls-pl"><p class="ls-now" id="lsn"></p><input type="range" class="ls-bar" id="lsr" min="0" max="1000" value="0" aria-label="Position in the chapter"><div class="ls-tm"><span id="lst0">0:00</span><span id="lst1">0:00</span></div>'+
'<div class="ls-ctl"><button type="button" id="lsp" aria-label="Previous chapter">'+ic('back')+'</button><button type="button" id="lsm" aria-label="Back 15 seconds">-15</button><button type="button" class="ls-pp" id="lsg" aria-label="Play">'+ic('play')+'</button><button type="button" id="lsf" aria-label="Forward 15 seconds">+15</button><button type="button" id="lsx" aria-label="Next chapter">'+ic('fwd')+'</button></div>'+
'<div class="ls-sp" role="group" aria-label="Speed">'+[0.75,1,1.25,1.5,2].map(r=>'<button type="button" data-r="'+r+'" aria-pressed="'+(r===rate)+'">'+r+'x</button>').join('')+'</div><audio id="lsau" preload="metadata"></audio></div><h2 style="max-width:760px;margin:0 auto 12px">Chapters</h2><ol class="ls-ch" id="lsc2"></ol>'+
'<p style="max-width:760px;margin:18px auto 0;font-size:.85rem;opacity:.75">This listening link is your personal key. Please do not share it. Lost it? Contact us with your order reference '+dE(K.ref)+'.</p>';
A=$('#lsau');A.playbackRate=rate;const g=$('#lsg'),bar=$('#lsr');let drag=false;
const pp=()=>{g.innerHTML=ic(A.paused?'play':'pause');g.setAttribute('aria-label',A.paused?'Play':'Pause')};
g.onclick=()=>{A.paused?A.play().catch(()=>{}):A.pause()};A.onplay=pp;A.onpause=()=>{pp();savePos()};
$('#lsm').onclick=()=>{A.currentTime=Math.max(0,A.currentTime-15)};$('#lsf').onclick=()=>{A.currentTime=Math.min(A.duration||0,A.currentTime+15)};
$('#lsp').onclick=()=>{if(A.currentTime>5)A.currentTime=0;else load(Math.max(0,CI-1),0,!A.paused)};$('#lsx').onclick=()=>load(Math.min(D.chapters.length-1,CI+1),0,!A.paused);
box.querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>{A.playbackRate=+b.dataset.r;box.querySelectorAll('[data-r]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));savePos()});
A.ontimeupdate=()=>{if(!drag&&A.duration)bar.value=Math.round(A.currentTime/A.duration*1000);$('#lst0').textContent=tm(A.currentTime);$('#lst1').textContent=tm(A.duration||D.chapters[CI].dur);if(Date.now()-SAVE>5000){SAVE=Date.now();savePos()}};
bar.oninput=()=>{drag=true;if(A.duration)$('#lst0').textContent=tm(bar.value/1000*A.duration)};bar.onchange=()=>{drag=false;if(A.duration)A.currentTime=bar.value/1000*A.duration};
A.onended=()=>{markDone(D.chapters[CI].id);if(CI<D.chapters.length-1)load(CI+1,0,true);else{chapters();savePos()}};
A.onerror=()=>{if(A.src)$('#lsn').insertAdjacentHTML('beforeend','<br><small style="color:#ffb3b3;letter-spacing:0;text-transform:none">This chapter could not play. Check your connection and press play again.</small>')};
if('mediaSession' in navigator){const ms=navigator.mediaSession;try{ms.setActionHandler('play',()=>A.play());ms.setActionHandler('pause',()=>A.pause());ms.setActionHandler('seekbackward',()=>{A.currentTime=Math.max(0,A.currentTime-15)});ms.setActionHandler('seekforward',()=>{A.currentTime=A.currentTime+15});ms.setActionHandler('previoustrack',()=>load(Math.max(0,CI-1),0,true));ms.setActionHandler('nexttrack',()=>load(Math.min(D.chapters.length-1,CI+1),0,true))}catch(_){}}
addEventListener('pagehide',savePos);
let st={};try{st=JSON.parse(localStorage.getItem(posKey())||'{}')}catch(_){}const i=Math.max(0,D.chapters.findIndex(c=>c.id===st.c));load(i,st.c?st.p||0:0,false)}
async function render(){if(location.hash!=='#listen'||!$('#lsb'))return;if(D&&A)return;const L=getKeys();let want='';try{want=sessionStorage.getItem('ub_listen_now')||''}catch(_){}
K=L.find(x=>x.ref===want)||L[0]||null;if(!K){noKey();return}$('#lsb').innerHTML='<p class="np-msg">Loading your audiobook...</p>';
try{const r=await fetch(API+'/api/books/audio/list?ref='+encodeURIComponent(K.ref)+'&t='+encodeURIComponent(K.t)),j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Could not open your audiobook.');D=j}
catch(e){if(/not valid/.test(e.message)){try{localStorage.setItem(KEYS,JSON.stringify(L.filter(x=>x.ref!==K.ref)))}catch(_){}}noKey(e.message);return}
putKey({ref:K.ref,t:K.t,title:D.title});$('#lsh').textContent=D.title;$('#lsa').textContent=D.narr||(D.author?'Read by '+D.author:'Audiobook');
const it=S.books&&S.books.items&&S.books.items[D.bookId],cv=$('#lsc');cv.innerHTML='';const hc=!!(it&&it.cover);cv.hidden=!hc;cv.parentElement.classList.toggle('nocv',!hc);if(hc)cv.append(mImg(it.cover,''));
if(!D.chapters.length){$('#lsb').innerHTML='<div class="np-empty"><h3>The chapters are on their way.</h3><p>We are still adding the recordings. Please check back soon; your link will keep working.</p></div>';D=null;return}ui()}
(window.ubNewPages=window.ubNewPages||[]).push(render);addEventListener('hashchange',render);// the chapter keeps playing while the visitor browses other pages
})();
