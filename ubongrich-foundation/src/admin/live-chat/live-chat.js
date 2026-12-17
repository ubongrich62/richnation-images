// ---------- live chat (visitors write from the chat button on the website; any staff member can answer)
let CHATN=0,CHATT=0,CHATSIG='';
async function chatCount(){const was=chatCount.n;try{CHATN=(await getCountFromServer(query(collection(fs,'chats'),where('unread','==',true)))).data().count}catch(_){return}chatCount.n=CHATN;if(was!==undefined&&CHATN>was)alertNew('New chat message from a visitor');const e=document.querySelector('[data-b="chat"]');if(e){e.textContent=CHATN;e.hidden=!CHATN}paintBadges(NCUR)}
async function vChat(open,quiet){clearTimeout(CHATT);const m=$('#main');let rows=[];
try{const s=await getDocs(query(collection(fs,'chats'),orderBy('updatedAt','desc'),limit(100)));rows=s.docs.map(d=>({_id:d.id,...conv(d.data())}))}catch(err){m.innerHTML='<div class="card"><p>Could not load chats: '+esc(err.message)+'</p><p class="mute">If this says "permission", publish the latest firestore.rules in Firebase (Firestore Database &gt; Rules).</p></div>';return}
let cfg={};try{cfg=(await get(ref(rt,'site/chat'))).val()||{}}catch(_){}CTH=JSON.parse(JSON.stringify(cfg.theme||{preset:'classic'}));
const cur=open&&rows.find(r=>r._id===open);
// a background check that finds nothing new leaves the screen exactly as it is
const sig=JSON.stringify([open||'',rows.map(r=>[r._id,String(r.updatedAt||''),r.status||'',!!r.unread,(r.msgs||r.messages||[]).length])]);if(quiet&&sig===CHATSIG){chatTick(cur);return}CHATSIG=sig;
const when=t=>t?new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
const ini=n=>esc((String(n||'V').trim()[0]||'V').toUpperCase());
const list='<ul class="achl">'+(rows.map(r=>'<li tabindex="0" role="button" class="'+(cur&&cur._id===r._id?'on':'')+(r.unread?' un':'')+'" data-o="'+esc(r._id)+'"><span class="achl-av">'+ini(r.name)+'</span><span class="achl-b"><span class="achl-t"><b>'+esc(r.name||'Visitor')+'</b><small>'+esc(when(r.updatedAt))+'</small></span><span class="achl-p">'+(r.status==='closed'?'<em>Closed</em> ':'')+(r.lastFrom==='admin'?'You: ':'')+esc(r.lastText||'')+'</span></span>'+(r.unread?'<i class="achl-n" aria-label="New">new</i>':'')+'</li>').join('')||'<li class="achl-e mute">No chats yet. When a visitor uses the chat button on the website, the conversation shows here and the team is alerted.</li>')+'</ul>';
const IC={mail:'<path d="M4 6h16v12H4z"/><path d="m4 7 8 6 8-6"/>',call:'<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',wa:'<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c.5 2 2.5 4 4.5 4.5l1.2-1.2 1.8.8v1.4"/>',send:'<path d="M4 12 20 4l-6 16-3-7z"/><path d="m11 13 9-9"/>',lock:'<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',open:'<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>'};
const ic=k=>'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+IC[k]+'</svg>';
const dayOf=t=>t?new Date(t).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}):'';
const hm=t=>t?new Date(t).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):'';
let conv1='<div class="ach-empty"><span class="achl-av">'+ic('send')+'</span><p>Pick a conversation to read and reply.<br><small class="mute">Replies show in the visitor\'s chat window on the website, in this same look.</small></p></div>';
if(cur){const ph=String(cur.contact||'').replace(/[^\d+]/g,''),isMail=/@/.test(cur.contact||'');let lastDay='';
 const msgs=(cur.msgs||[]).map(x=>{const d=dayOf(x.at);const sep=d&&d!==lastDay?'<div class="ach-day">'+esc(d)+'</div>':'';lastDay=d||lastDay;const team=x.from==='admin';
  return sep+'<div class="ach-q '+(team?'t':'v')+'">'+(team?'<span class="who">'+esc(x.by||'Team')+'</span>':'')+'<span class="tx">'+esc(x.text)+'</span><span class="tm">'+esc(hm(x.at))+'</span></div>'}).join('');
 conv1='<div class="ach" id="ach"><header class="ach-h"><button type="button" class="ach-ib ach-back" id="chback" aria-label="Back to all chats" title="All chats"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><span class="ach-av"><img alt="" src="'+esc(ctSrc(CTH.logo)||'/img/logo-84305b4a.webp')+'"></span><div class="ach-n"><b>'+esc(cur.name||'Visitor')+'</b><small>'+esc(cur.contact||'No contact given')+(cur.page?' · from #'+esc(cur.page):'')+(cur.status==='closed'?' · closed':'')+'</small></div><div class="ach-act">'
 +(isMail?'<a class="ach-ib" title="Email" aria-label="Email" href="mailto:'+esc(cur.contact)+'">'+ic('mail')+'</a>':ph.length>6?'<a class="ach-ib" title="Call" aria-label="Call" href="tel:'+esc(ph)+'">'+ic('call')+'</a><a class="ach-ib" title="WhatsApp" aria-label="WhatsApp" target="_blank" rel="noopener" href="https://wa.me/'+esc(ph.replace(/\D/g,''))+'">'+ic('wa')+'</a>':'')
 +'<button type="button" class="ach-ib" id="chs" title="'+(cur.status==='closed'?'Reopen chat':'Close chat')+'" aria-label="'+(cur.status==='closed'?'Reopen chat':'Close chat')+'">'+ic(cur.status==='closed'?'open':'lock')+'</button></div></header>'
 +'<div class="ach-m" id="chm">'+(msgs||'<p class="ach-day">No messages yet</p>')+'</div>'
 +'<form id="chf" class="ach-f"><textarea id="cht" rows="1" maxlength="2000" placeholder="Type your reply..." aria-label="Your reply" required></textarea><button class="ach-snd" type="submit" aria-label="Send reply">'+ic('send')+'</button></form><small class="ach-hint">Enter sends on a computer · Shift+Enter for a new line</small></div>'}
m.innerHTML='<div class="card"><details><summary><b>Chat button settings</b></summary><div style="display:grid;gap:6px;margin-top:8px"><label><input type="checkbox" id="cco"'+(cfg.off?'':' checked')+'> Show the chat button on the website</label><label>Window title <input id="cct" maxlength="60" value="'+esc(cfg.title||'')+'" placeholder="Chat with us"></label><label>Greeting <textarea id="ccg" rows="2" maxlength="400" placeholder="Hello! Welcome to UbongRich Foundation. Ask us anything...">'+esc(cfg.greeting||'')+'</textarea></label>'+ctUI()+'<div><button class="btn sm" id="ccs">Save chat settings</button></div></div></details></div>'
 +'<div class="chg'+(cur?' has':'')+'"><div class="card achc">'+list+'</div><div class="achp">'+conv1+'</div></div>';achLook();
ctWire();$('#ccs').onclick=async()=>{try{await set(ref(rt,'site/chat'),{off:!$('#cco').checked,title:$('#cct').value.trim(),greeting:$('#ccg').value.trim(),theme:ctClean()});bumpPub();toast('Chat settings saved.')}catch(err){toast('Failed: '+err.message)}};
m.querySelectorAll('[data-o]').forEach(li=>{li.onclick=()=>vChat(li.dataset.o);li.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();vChat(li.dataset.o)}}});
if(cur){const b=$('#chm');b.scrollTop=b.scrollHeight;$('#chback').onclick=()=>vChat();
 if(cur.unread)api('/chat/status',{id:cur._id,status:'read'}).then(chatCount).catch(()=>{});
 $('#chs').onclick=async()=>{const closing=cur.status!=='closed',b=$('#chs');b.disabled=true;try{await api('/chat/status',{id:cur._id,status:closing?'closed':'open'});CHATSIG='';if(closing){toast('Chat closed. The visitor sees that it was closed and can write again to reopen it.');vChat()}else{toast('Chat reopened.');vChat(cur._id)}}catch(err){b.disabled=false;toast('Could not change the chat: '+err.message)}};
 const t=$('#cht');const fine=matchMedia('(pointer:fine)').matches;t.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&(ev.ctrlKey||ev.metaKey||(fine&&!ev.shiftKey))){ev.preventDefault();$('#chf').requestSubmit()}});t.addEventListener('input',()=>{t.style.height='auto';t.style.height=Math.min(140,t.scrollHeight)+'px'});
 $('#chf').onsubmit=async ev=>{ev.preventDefault();const text=t.value.trim();if(!text)return;const sb=ev.target.querySelector('button');sb.disabled=true;try{const rr=await api('/chat/reply',{id:cur._id,text});t.value='';if(rr&&rr.push==='sent')toast('Sent. The visitor also got a pop-up on their phone.');vChat(cur._id)}catch(err){toast('Not sent: '+err.message);sb.disabled=false}}}
chatCount();
chatTick(cur)}
// check for new messages every 15 seconds while this screen is open; the screen is redrawn only when something changed,
// and never while a reply is being typed or the admin is scrolling or tapping
function chatTick(cur){clearTimeout(CHATT);CHATT=setTimeout(()=>{if(location.hash.slice(1)!=='chat')return;if((($('#cht')||{}).value)||document.querySelector('#main details[open],.mdl')||(typeof UIT!=='undefined'&&Date.now()-UIT<8000))return chatTick(cur);vChat(cur&&cur._id,true)},15000)}
// The admin chat screen uses the same look as the chat window on the website (Chat look: colours, background, logo, bubble shape).
function achLook(){const pv=document.getElementById('ach');if(!pv)return;const v=ucVars(CTH);Object.entries(v).forEach(([k,x])=>{if(k.startsWith('--'))pv.style.setProperty(k,x)});
 pv.dataset.shape=['round','square'].includes(CTH.shape)?CTH.shape:'';const u=ctSrc(CTH.bgImage);let bi='none',bs='auto';
 if(u){bi='url("'+u.replace(/["\\]/g,'')+'")';bs=CTH.bgTile?'auto':'cover'}else if(v.dots){bi='radial-gradient(color-mix(in srgb,var(--uc-acc) 22%,transparent) 1.5px,transparent 1.6px)';bs='22px 22px'}
 pv.style.setProperty('--uc-bgimg',bi);pv.style.setProperty('--uc-bgsz',bs)}
if(!document.getElementById('achcss')){const st=document.createElement('style');st.id='achcss';st.textContent=`
.chg{display:grid;grid-template-columns:minmax(240px,1fr) 2fr;gap:12px;align-items:start}
@media(max-width:800px){.chg{grid-template-columns:1fr}.chg.has .achc{display:none}}
.achc{margin:0;padding:6px!important;max-height:70vh;overflow:auto}
.achl{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.achl li{display:flex;align-items:center;gap:10px;padding:10px;border-radius:14px;cursor:pointer;transition:background .2s}
.achl li:hover,.achl li:focus-visible{background:color-mix(in srgb,var(--o,#F58220) 10%,transparent);outline:none}
.achl li.on{background:color-mix(in srgb,var(--o,#F58220) 18%,transparent)}
.achl-av{width:42px;height:42px;flex:none;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,#ffb066,#F58220);color:#111;font-weight:800}
.achl-b{flex:1;min-width:0;display:grid;gap:2px}.achl-t{display:flex;justify-content:space-between;gap:8px}.achl-t small{color:var(--mute);white-space:nowrap}
.achl-p{color:var(--mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.9rem}.achl-p em{color:var(--o,#F58220);font-style:normal;font-weight:700}
.achl li.un .achl-p{color:var(--fg);font-weight:600}
.achl-n{flex:none;background:#F58220;color:#111;font:800 .68rem/1 Manrope,system-ui,sans-serif;font-style:normal;padding:5px 8px;border-radius:999px;text-transform:uppercase}
.achl-e{padding:14px!important;cursor:default!important}
.achp{min-width:0}
.ach-empty{display:grid;place-items:center;text-align:center;gap:10px;padding:48px 16px;border:1px dashed var(--line);border-radius:22px;color:var(--mute)}
.ach{--uc-hd:#1f1f1f;--uc-hdfg:#fff;--uc-bg:#e7dfd4;--uc-in:#fff;--uc-infg:#111;--uc-out:#ffe3c4;--uc-outfg:#111;--uc-acc:#F58220;--uc-accfg:#111;--uc-panel:#fff;--uc-panelfg:#111;display:flex;flex-direction:column;height:min(72vh,680px);min-height:420px;border-radius:22px;overflow:hidden;background:var(--uc-panel);box-shadow:0 18px 50px rgba(0,0,0,.35);font:400 .95rem Manrope,system-ui,sans-serif}
.ach-h{display:flex;align-items:center;gap:12px;padding:12px 14px;background:var(--uc-hd);color:var(--uc-hdfg);box-shadow:0 2px 10px rgba(0,0,0,.25);z-index:1}
.ach-av{width:42px;height:42px;border-radius:50%;flex:none;display:grid;place-items:center;overflow:hidden;background:var(--uc-hd);border:2px solid var(--uc-acc)}.ach-av img{width:32px;height:32px;object-fit:contain}
.ach-n{flex:1;min-width:0}.ach-n b{display:block;line-height:1.2}.ach-n small{display:block;opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ach-act{display:flex;gap:6px}.ach-back{display:none!important}@media(max-width:800px){.ach-back{display:grid!important}}
.ach-ib{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;border:0;cursor:pointer;color:var(--uc-hdfg);background:color-mix(in srgb,var(--uc-hdfg) 14%,transparent);transition:background .2s,color .2s;text-decoration:none}
.ach-ib:hover,.ach-ib:focus-visible{background:var(--uc-acc);color:var(--uc-accfg)}
.ach-m{flex:1;overflow:auto;padding:14px 12px;display:flex;flex-direction:column;gap:4px;background-color:var(--uc-bg);background-image:var(--uc-bgimg,none);background-size:var(--uc-bgsz,auto);background-position:center;scroll-behavior:smooth}
.ach-day{align-self:center;background:rgba(0,0,0,.28);color:#fff;font-size:.72rem;font-weight:700;padding:3px 10px;border-radius:999px;margin:6px 0}
.ach-q{position:relative;max-width:82%;padding:7px 10px 6px;line-height:1.4;word-wrap:break-word;border-radius:16px;box-shadow:0 1px 1.5px rgba(0,0,0,.18);margin-top:4px;white-space:pre-wrap}
.ach-q.v{align-self:flex-start;background:var(--uc-out);color:var(--uc-outfg);border-bottom-left-radius:4px}
.ach-q.t{align-self:flex-end;background:var(--uc-in);color:var(--uc-infg);border-bottom-right-radius:4px}
.ach-q.v::before{content:"";position:absolute;left:-7px;bottom:0;width:12px;height:14px;background:inherit;clip-path:polygon(100% 0,100% 100%,0 100%)}
.ach-q.t::before{content:"";position:absolute;right:-7px;bottom:0;width:12px;height:14px;background:inherit;clip-path:polygon(0 0,100% 100%,0 100%)}
.ach[data-shape=round] .ach-q{border-radius:22px}.ach[data-shape=square] .ach-q{border-radius:6px}.ach[data-shape=round] .ach-q::before,.ach[data-shape=square] .ach-q::before{display:none}
.ach-q .who{display:block;font-size:.76rem;font-weight:800;color:var(--uc-acc);margin-bottom:1px;white-space:normal}
.ach-q .tm{float:right;font-size:.68rem;opacity:.65;margin:6px 0 -2px 10px;white-space:nowrap}
.ach-f{display:flex;gap:8px;align-items:flex-end;padding:10px;background:var(--uc-panel);border-top:1px solid color-mix(in srgb,var(--uc-panelfg) 12%,transparent);margin:0}
.ach-f textarea{flex:1;resize:none;min-height:42px;max-height:140px;padding:10px 14px;border-radius:22px;font:inherit;background:color-mix(in srgb,var(--uc-panelfg) 6%,var(--uc-panel));color:var(--uc-panelfg);border:1px solid color-mix(in srgb,var(--uc-panelfg) 15%,transparent)}
.ach-f textarea::placeholder{color:var(--uc-panelfg);opacity:.5}.ach-f textarea:focus{outline:2px solid var(--uc-acc);outline-offset:1px}
.ach-snd{width:44px;height:44px;flex:none;border-radius:50%;border:0;display:grid;place-items:center;cursor:pointer;background:var(--uc-acc);color:var(--uc-accfg);transition:transform .2s}.ach-snd:hover{transform:scale(1.08)}.ach-snd:disabled{opacity:.6}
.ach-hint{display:block;padding:0 14px 8px;background:var(--uc-panel);color:var(--uc-panelfg);opacity:.55;font-size:.72rem}
@media(pointer:coarse){.ach-hint{display:none}}
`;document.head.appendChild(st)}
