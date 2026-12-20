// Book mockups: choose how a book is shown on the website (20 scenes from mockup-kit.js, or the normal 3D book).
// A new choice is a draft (mockupNext, mockupNextCard, mockupNextAt) until it is made live now or at a set time.
const mkSrcA=v=>{v=String(v||'');return v.startsWith('media:')?'/api/media/'+v.slice(6)+'?w=480':/^https:\/\//.test(v)?v:''};
const mkName=id=>!id||id==='plain'?'Normal 3D book (no mockup)':((MK_SCENES.find(s=>s[0]===id)||[])[1]||id);
// A draft whose time has come becomes the live mockup. Returns the changes to save, or null.
function mockupDue(b,now){if(!b||!b.mockupNext||!b.mockupNextAt||+b.mockupNextAt>now)return null;const hist=[{m:b.mockup||'plain',card:!!b.mockupCard,at:now}].concat(b.mockupHistory||[]).filter(h=>h&&h.m).slice(0,8);return{mockup:b.mockupNext==='plain'?'':b.mockupNext,mockupCard:!!b.mockupNextCard,mockupHistory:hist,mockupNext:null,mockupNextAt:null,mockupNextCard:null}}
function mkThumb(b,id){const o={title:b.title,author:b.author};if(id&&id!=='plain'&&MK_DRAW[id])return mkScene(id,o);return'<div class="ubmk mks-plain"><span class="mk-cv"><b class="mk-ft">'+esc(b.title||'')+'</b><img class="mk-img" alt=""></span></div>'}
function mkReady(root,b){mkFill(root,im=>{const u=mkSrcA(b.cover);if(u)im.src=u;else im.remove()});mkFit(root)}
async function mockupStudio(b,onDone){if(!b||!b.id){toast('Save the book first, then choose a mockup.');return}
let sel=b.mockupNext||b.mockup||'plain',card=b.mockupNext?!!b.mockupNextCard:!!b.mockupCard;
const ids=['plain'].concat(MK_SCENES.map(s=>s[0]));
const mm=modal('<h2>Book mockup: '+esc(b.title||'')+'</h2><p class="mute">Choose how this book is shown on the website. A new choice is saved as a <b>draft</b> first: preview it, then make it live now or at a time you choose. You can change it any time, and earlier choices are kept.</p>'
+(b.cover?'':'<p class="mks-warn">This book has no cover picture yet, so the mockups show the title. Add the cover with Edit.</p>')
+'<div class="mks"><div class="mks-l"><h3>1. Choose a mockup</h3><div class="mks-grid" id="mkg">'+ids.map(id=>{const sc=MK_SCENES.find(s=>s[0]===id);return'<button type="button" class="mks-st" data-mk="'+id+'" aria-pressed="false">'+mkThumb(b,id)+'<b>'+esc(mkName(id))+'</b><small>'+esc(sc?sc[2]:'How books show now')+'</small></button>'}).join('')+'</div></div>'
+'<div class="mks-r"><h3>2. Check it</h3><div id="mkbig" class="mks-big"></div><p id="mkname" class="mks-name"></p>'
+'<label class="mks-ck"><input type="checkbox" id="mkcard"> Also show it on the small book card in the shop. Without this tick it shows at the top of the book\'s own window.</label>'
+'<div class="row"><button type="button" class="btn" id="mksave">Save as draft</button></div><p id="mkm" role="alert" class="mute"></p></div></div>'
+'<div class="card mks-state" id="mkstate"></div><div class="row"><button type="button" class="btn g" id="mkx">Close</button></div>');
mm.querySelector('[role=dialog]').classList.add('mks-dlg');
const $m=s=>mm.querySelector(s);$m('#mkcard').checked=card;
const show=()=>{mm.querySelectorAll('.mks-st').forEach(bt=>bt.setAttribute('aria-pressed',bt.dataset.mk===sel));const g=$m('#mkbig');g.innerHTML=mkThumb(b,sel);mkReady(g,b);$m('#mkname').textContent=mkName(sel);$m('#mkcard').disabled=sel==='plain';$m('.mks-ck').classList.toggle('off',sel==='plain')};
mkReady($m('#mkg'),b);
$m('#mkg').onclick=e=>{const bt=e.target.closest('[data-mk]');if(bt){sel=bt.dataset.mk;show();if(innerWidth<760)$m('#mkbig').scrollIntoView({block:'start',behavior:'smooth'})}};
$m('#mkcard').onchange=e=>{card=e.target.checked};
const save=async ch=>{await update(ref(rt,'site/books/items/'+b.id),ch);Object.keys(ch).forEach(k=>{if(ch[k]==null)delete b[k];else b[k]=ch[k]});bumpPub();state();onDone&&onDone(b)};
$m('#mksave').onclick=async()=>{const bt=$m('#mksave');bt.disabled=true;$m('#mkm').textContent='Saving the draft...';try{await save({mockupNext:sel,mockupNextCard:sel!=='plain'&&card,mockupNextAt:null});$m('#mkm').textContent='Draft saved. It is not on the website yet: check it below, then make it live.';toast('Draft mockup saved.');$m('#mkstate').scrollIntoView({block:'start',behavior:'smooth'})}catch(err){$m('#mkm').textContent='Not saved: '+err.message}bt.disabled=false};
const preview=async()=>{let v={};try{v=(await get(ref(rt,'site/books'))).val()||{}}catch(_){}const items=Object.assign({},v.items||{}),it=Object.assign({},items[b.id]||b);it.mockup=b.mockupNext==='plain'?'':b.mockupNext;it.mockupCard=!!b.mockupNextCard;delete it.mockupNext;delete it.mockupNextAt;items[b.id]=it;previewFrame({type:'ubong-books',books:Object.assign({},v,{items}),page:'books',bk:b.id},'#books')};
const loc=ms=>{const t=new Date(ms),z=n=>String(n).padStart(2,'0');return t.getFullYear()+'-'+z(t.getMonth()+1)+'-'+z(t.getDate())+'T'+z(t.getHours())+':'+z(t.getMinutes())};
const fmt=ms=>new Date(+ms).toLocaleString([],{dateStyle:'medium',timeStyle:'short'});
const where=c=>c?'In the book window and on the shop card':'In the book window';
function state(){const s=$m('#mkstate'),th=(id,c,l,extra)=>'<figure class="mks-th">'+mkThumb(b,id)+'<figcaption><b>'+l+'</b><small>'+esc(mkName(id))+(id&&id!=='plain'?' · '+where(c):'')+'</small></figcaption>'+(extra||'')+'</figure>';const when=b.mockupNextAt?fmt(b.mockupNextAt):'';
s.innerHTML='<h3>3. Put it on the website</h3><div class="mks-row">'+th(b.mockup||'plain',b.mockupCard,'Live on the website now')
+(b.mockupNext?th(b.mockupNext,b.mockupNextCard,when?'Draft: goes live '+esc(when):'Draft: not on the website yet','<div class="mks-act"><button type="button" class="btn sm" id="mklive">Make it live now</button><button type="button" class="btn g sm" id="mkpv">Preview on the website</button><label class="mks-when">Or go live on <input type="datetime-local" id="mkat" value="'+(b.mockupNextAt?loc(+b.mockupNextAt):'')+'"></label><button type="button" class="btn g sm" id="mksch">'+(when?'Change the time':'Set the time')+'</button>'+(when?'<button type="button" class="btn g sm" id="mkuns">Cancel the time</button>':'')+'<button type="button" class="btn d sm" id="mkdis">Delete the draft</button></div>'):'<p class="mute">No draft yet. Choose a mockup above and press Save as draft.</p>')+'</div>'
+((b.mockupHistory||[]).length?'<h3>Earlier choices</h3><div class="mks-row">'+b.mockupHistory.map((h,i)=>th(h.m,h.card,'Used until '+esc(new Date(+h.at).toLocaleDateString([],{dateStyle:'medium'})),'<button type="button" class="btn g sm" data-re="'+i+'">Use this again</button>')).join('')+'</div>':'');
mkReady(s,b);const q=k=>s.querySelector(k);
if(q('#mklive'))q('#mklive').onclick=async()=>{if(!confirm('Put the draft mockup on the website now?'))return;try{await save(mockupDue(Object.assign({},b,{mockupNextAt:1}),Date.now()));toast('The new mockup is live.')}catch(err){toast(err.message)}};
if(q('#mkpv'))q('#mkpv').onclick=preview;
if(q('#mksch'))q('#mksch').onclick=async()=>{const t=new Date(q('#mkat').value).getTime();if(!(t>Date.now())){toast('Choose a time in the future.');q('#mkat').focus();return}try{await save({mockupNextAt:t});toast('The new mockup goes live on '+fmt(t)+'.')}catch(err){toast(err.message)}};
if(q('#mkuns'))q('#mkuns').onclick=async()=>{try{await save({mockupNextAt:null});toast('Time cancelled. The draft waits until you make it live.')}catch(err){toast(err.message)}};
if(q('#mkdis'))q('#mkdis').onclick=async()=>{if(!confirm('Delete this draft? The live mockup stays.'))return;try{await save({mockupNext:null,mockupNextAt:null,mockupNextCard:null});toast('Draft deleted.')}catch(err){toast(err.message)}};
s.querySelectorAll('[data-re]').forEach(bt=>bt.onclick=async()=>{const h=b.mockupHistory[+bt.dataset.re];try{await save({mockupNext:h.m,mockupNextCard:!!h.card,mockupNextAt:null});toast('That choice is now the draft. Make it live when you are ready.')}catch(err){toast(err.message)}})}
$m('#mkx').onclick=()=>mm.remove();show();state()}
