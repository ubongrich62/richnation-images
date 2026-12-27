// ================= Daily Word (release 2026.12.27.1): automatic Bible verses, greetings and reminders =================
// The server (worker/src/devotion.js) sends them on time in Nigeria time; this page switches them on or off, sets the
// times and channels, edits every message and verse, shows this week's plan and history, and can send one now.
let DW=null,DWT='overview',DWQ='';
const DW_DAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const DW_CH=[['push','Phone notifications','Everyone who turned on notifications in the app or on the website.'],['community','Community: Daily Word room','A read-only room everyone in the community is in. Posted as "UbongRich Foundation".'],['site','Website card','The Daily Word card on the home page, plus personal birthday and "time with us" messages worked out on the phone.'],['email','Email','The Monday "Word for the week", special days like Christmas, and birthday emails to Community members.']];
const dwHm=m=>m==null?'':String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const dwCan=()=>ROLE!=='viewer';
async function vDailyWord(quiet){
 const tabs=[['overview','Overview'],['times','Times and channels'],['messages','Messages'],['verses','Bible verses'],['send','Send now'],['log','History']];
 if(!quiet||!DW)$('#main').innerHTML='<div class="card"><h2>Daily Word</h2><p class="mute">Loading...</p></div>';
 try{DW=await api('/devotion/info',{})}catch(e){$('#main').innerHTML='<div class="card"><h2>Daily Word</h2><p>'+esc(e.message)+'</p></div>';return}
 if(!DW.d1){$('#main').innerHTML='<div class="card"><h2>Daily Word</h2><p>The database (Cloudflare D1) is not connected, so Daily Word cannot run yet.</p></div>';return}
 $('#main').innerHTML='<div class="card"><div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h2 style="margin:0">Daily Word</h2><span class="dw-state '+(DW.settings.on?'on':'off')+'">'+(DW.settings.on?'Switched on':'Switched off')+'</span></div>'+
 '<p class="mute" style="margin:8px 0 0">Bible verses, greetings and reminders sent by the UbongRich Foundation, on time, in Nigeria time. Verses are from the Good News Translation; please check the wording against your own Good News Bible.</p>'+
 '<div class="nw-tabs" role="tablist" style="margin-top:12px">'+tabs.map(([k,l])=>'<button type="button" role="tab" aria-selected="'+(DWT===k)+'" class="nw-tab'+(DWT===k?' on':'')+'" data-dwt="'+k+'">'+l+'</button>').join('')+'</div></div><div id="dwbx"></div>';
 document.querySelectorAll('[data-dwt]').forEach(b=>b.onclick=()=>{DWT=b.dataset.dwt;vDailyWord(true)});
 const box=$('#dwbx');({overview:dwOverview,times:dwTimes,messages:dwMessages,verses:dwVerses,send:dwSend,log:dwLog}[DWT]||dwOverview)(box);
}
const dwMsgHTML=m=>m?'<div class="dw-prev"><b>'+esc(m.title)+'</b><p>'+esc(m.text)+'</p>'+(m.verse?'<blockquote>“'+esc(m.verse.text)+'”<cite>'+esc(m.verse.ref)+' (GNT)</cite></blockquote>':'')+'</div>':'';
async function dwSave(body,msg){if(!dwCan()){toast('Your access can look but not change this.');return false}try{DW=await api('/devotion/save',body);toast(msg||'Saved.');return true}catch(e){toast(e.message);return false}}
function dwOverview(box){const s=DW.stats;
 box.innerHTML='<div class="card"><div class="row" style="justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><div><h3 style="margin:0">Daily Word is '+(DW.settings.on?'on':'off')+'</h3><p class="mute" style="margin:4px 0 0">'+(DW.settings.on?'Messages go out by themselves at the times below.':'Nothing is sent and the website card is hidden.')+'</p></div>'+
 '<button class="btn'+(DW.settings.on?' ghost':'')+'" id="dwtog"'+(dwCan()?'':' disabled')+'>'+(DW.settings.on?'Switch off':'Switch on')+'</button></div></div>'+
 '<div class="card"><h3 style="margin-top:0">On the website now</h3>'+dwMsgHTML(DW.now)+'<p class="mute" style="font-size:.8rem;margin:10px 0 0">'+esc(DW.credit)+'</p></div>'+
 '<div class="card"><h3 style="margin-top:0">Birthdays</h3><div class="au-g">'+[[s.bdaysToday,'Birthdays today','phones and members'],[s.phoneBdays,'Phones with a birthday','set on the website card'],[s.memberBdays,'Members with a birthday','Community profile or volunteer form'],[s.reach,'Phones for personal messages','notifications on']].map(x=>'<div class="au-t"><b>'+(+x[0]||0)+'</b><span>'+esc(x[1])+'</span><small>'+esc(x[2])+'</small></div>').join('')+'</div></div>'+
 '<div class="card"><h3 style="margin-top:0">The next 8 days</h3><div class="dw-week">'+DW.week.map(d=>'<div class="dw-day"><b>'+DW_DAYS[d.wd]+'</b> <span class="mute">'+esc(new Date(d.date+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'}))+'</span><ul>'+(d.items.length?d.items.map(i=>'<li><span class="dw-tm">'+dwHm(i.at)+'</span> '+esc(i.personal?i.label:i.title||i.label)+'</li>').join(''):'<li class="mute">Nothing planned</li>')+'</ul></div>').join('')+'</div></div>';
 $('#dwtog').onclick=async()=>{const on=!DW.settings.on;if(!on&&!confirm('Switch off Daily Word? Nothing will be sent until you switch it on again.'))return;if(await dwSave({settings:{...DW.settings,on}},on?'Daily Word is on.':'Daily Word is off.'))vDailyWord(true)};
}
function dwTimes(box){const S=DW.settings,SL=DW.slots;
 box.innerHTML='<div class="card"><h3 style="margin-top:0">Where the messages go</h3>'+DW_CH.map(([k,l,h])=>'<label class="dw-ck"><input type="checkbox" data-ch="'+k+'"'+(S.chan[k]?' checked':'')+'><span><b>'+l+'</b><small>'+esc(h)+'</small></span></label>').join('')+
 '<label class="dw-ck"><input type="checkbox" id="dwwk"'+(S.weekly?' checked':'')+'><span><b>Email the Monday word as "Word for the week"</b><small>Goes to everyone subscribed to email updates, within the daily email limit set in Email updates.</small></span></label></div>'+
 '<div class="card"><h3 style="margin-top:0">What is sent and when (Nigeria time)</h3><div class="dw-slots">'+Object.keys(SL).map(k=>'<div class="dw-slot"><label class="dw-ck"><input type="checkbox" data-sl="'+k+'"'+(S.slots[k].on?' checked':'')+'><span><b>'+esc(SL[k].label)+'</b>'+(SL[k].days.length&&SL[k].days.length<7?'<small>'+SL[k].days.map(d=>DW_DAYS[d]).join(', ')+'</small>':'')+(k==='seasons'?'<small>Each special day has its own time in Messages.</small>':'')+'</span></label>'+(SL[k].time?'<input type="time" data-tm="'+k+'" value="'+esc(S.slots[k].time)+'" aria-label="Time for '+esc(SL[k].label)+'">':'')+'</div>').join('')+'</div>'+
 '<p class="mute" style="font-size:.85rem">On Wednesdays the prayer and fasting reminder takes the place of the morning word. On special days (Christmas, New Year, Easter and others) the special message takes the place of the regular one, so nobody gets two at once.</p>'+
 '<button class="btn" id="dwts"'+(dwCan()?'':' disabled')+'>Save</button></div>';
 $('#dwts').onclick=async()=>{const s={on:S.on,weekly:$('#dwwk').checked,chan:{},slots:{}};
  box.querySelectorAll('[data-ch]').forEach(i=>s.chan[i.dataset.ch]=i.checked);
  Object.keys(SL).forEach(k=>{const t=box.querySelector('[data-tm="'+k+'"]');s.slots[k]={on:box.querySelector('[data-sl="'+k+'"]').checked,time:t?t.value:''}});
  if(await dwSave({settings:s}))vDailyWord(true)};
}
function dwMessages(box){const W=DW.words,can=dwCan();
 const grp=(key,b,label,note)=>'<details class="dw-grp"><summary><b>'+esc(label)+'</b><span class="mute"> · '+b.texts.length+' version'+(b.texts.length===1?'':'s')+'</span></summary>'+(note?'<p class="mute" style="font-size:.85rem">'+note+'</p>':'')+
  '<label>Heading</label><input data-k="'+key+'" data-f="title" maxlength="65" value="'+esc(b.title)+'"><label>Messages <small class="mute">(one version per box; they take turns week by week)</small></label>'+
  b.texts.map((t,i)=>'<textarea data-k="'+key+'" data-f="t" rows="3" maxlength="600">'+esc(t)+'</textarea>').join('')+'<textarea data-k="'+key+'" data-f="t" rows="2" maxlength="600" placeholder="Add another version (optional)"></textarea></details>';
 const R={wed:'Wednesday prayer and fasting',weekend:'Friday: happy weekend',satEve:'Saturday evening: getting ready for Sunday',bday:'Birthday wishes',week1:'One week with us',months:'Months with us',years:'Years with us'};
 box.innerHTML='<div class="card"><h3 style="margin-top:0">Messages</h3><p class="mute">Edit the words for each day and reminder. <b>{name}</b> becomes the person\'s first name (birthdays) and <b>{n}</b> the time with us, like "3 months". A verse from the matching theme is added to each message by itself.</p>'+
 '<h4>Morning word, each day</h4>'+[1,2,3,4,5,6,0].map(d=>grp('m'+d,W.morning[d],DW_DAYS[d]+' morning',d===3?'Used on Wednesdays only if the prayer and fasting reminder is switched off.':'')).join('')+
 '<h4>Reminders and personal messages</h4>'+Object.keys(R).map(k=>grp(k,W[k],R[k],k==='bday'?'Leave out {name} if you prefer: on the website and on phones without a name it reads "Happy birthday!".':'')).join('')+
 '<h4>Special days</h4>'+W.specials.map((s,i)=>'<details class="dw-grp"><summary><b>'+esc(s.title)+'</b><span class="mute"> · '+(s.md==='easter'?'Easter Sunday (moves each year; this year '+esc(DW.easter)+')':s.md==='goodfriday'?'Good Friday (moves with Easter)':esc(s.md.split('-').reverse().join('/')))+(s.on===false?' · off':'')+'</span></summary>'+
  '<label class="dw-ck"><input type="checkbox" data-sp="'+i+'" data-f="on"'+(s.on!==false?' checked':'')+'><span><b>Send this special day</b></span></label><div class="row" style="gap:10px;flex-wrap:wrap"><div style="flex:1;min-width:200px"><label>Heading</label><input data-sp="'+i+'" data-f="title" maxlength="65" value="'+esc(s.title)+'"></div><div><label>Time</label><input type="time" data-sp="'+i+'" data-f="time" value="'+esc(s.time)+'"></div></div><label>Message</label><textarea data-sp="'+i+'" data-f="text" rows="3" maxlength="600">'+esc(s.text)+'</textarea></details>').join('')+
 '<div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn" id="dwms"'+(can?'':' disabled')+'>Save messages</button><button class="btn ghost" id="dwmr"'+(can?'':' disabled')+'>Go back to the original words</button></div></div>';
 $('#dwms').onclick=async()=>{const w=JSON.parse(JSON.stringify(W)),tgt=k=>k[0]==='m'&&/^m\d$/.test(k)?w.morning[k.slice(1)]:w[k];
  const keys=new Set([...box.querySelectorAll('[data-k]')].map(e=>e.dataset.k));
  keys.forEach(k=>{const o=tgt(k);o.title=box.querySelector('[data-k="'+k+'"][data-f="title"]').value;o.texts=[...box.querySelectorAll('[data-k="'+k+'"][data-f="t"]')].map(e=>e.value.trim()).filter(Boolean)});
  w.specials.forEach((s,i)=>{const g=f=>box.querySelector('[data-sp="'+i+'"][data-f="'+f+'"]');s.on=g('on').checked;s.title=g('title').value;s.time=g('time').value;s.text=g('text').value});
  if(await dwSave({words:w},'Messages saved.'))vDailyWord(true)};
 $('#dwmr').onclick=async()=>{if(!confirm('Replace all your edited messages with the original words?'))return;if(await dwSave({reset:'words'},'The original words are back.'))vDailyWord(true)};
}
function dwVerses(box){const V=DW.verses,can=dwCan(),q=DWQ.toLowerCase();
 const list=V.map((v,i)=>[v,i]).filter(([v])=>!q||(v.ref+' '+v.text+' '+v.themes).toLowerCase().includes(q));
 box.innerHTML='<div class="card"><h3 style="margin-top:0">Bible verses ('+V.length+')</h3><p class="mute">Good News Translation. The American Bible Society allows up to 500 verses with the credit line, which shows on the website card and in every email. <b>Please check each verse against your own Good News Bible</b> and correct any wording here.</p>'+
 '<p class="mute" style="font-size:.85rem">Themes decide where a verse is used: work, newweek, life, prayer, fasting, sunday, sundayprep, giving, hope, peace, thanks, birthday, new, christmas, goodfriday, easter, children, nation.</p>'+
 '<div class="row" style="gap:8px;flex-wrap:wrap"><input id="dwvq" placeholder="Search a verse, book or theme" value="'+esc(DWQ)+'" style="flex:1;min-width:200px"><button class="btn ghost" id="dwvadd"'+(can?'':' disabled')+'>Add a verse</button></div>'+
 '<div class="dw-vl">'+list.map(([v,i])=>'<div class="dw-v'+(v.on===false?' off':'')+'" data-i="'+i+'"><div class="row" style="gap:8px;flex-wrap:wrap"><input data-f="ref" maxlength="60" value="'+esc(v.ref)+'" aria-label="Reference" style="flex:1;min-width:140px"><input data-f="themes" maxlength="120" value="'+esc(v.themes)+'" aria-label="Themes" style="flex:2;min-width:180px"></div><textarea data-f="text" rows="2" maxlength="700" aria-label="Verse text">'+esc(v.text)+'</textarea><label class="dw-ck sm"><input type="checkbox" data-f="on"'+(v.on!==false?' checked':'')+'><span>Use this verse</span></label></div>').join('')+'</div>'+
 '<div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn" id="dwvs"'+(can?'':' disabled')+'>Save verses</button><button class="btn ghost" id="dwvr"'+(can?'':' disabled')+'>Go back to the original list</button></div></div>';
 const read=()=>{const v=JSON.parse(JSON.stringify(V));box.querySelectorAll('.dw-v[data-i]').forEach(el=>{const x=v[+el.dataset.i];x.ref=el.querySelector('[data-f=ref]').value;x.themes=el.querySelector('[data-f=themes]').value;x.text=el.querySelector('[data-f=text]').value;x.on=el.querySelector('[data-f=on]').checked});return v};
 $('#dwvq').onkeydown=e=>{if(e.key==='Enter'){DW.verses=read();DWQ=e.target.value.trim();dwVerses(box)}};
 $('#dwvadd').onclick=()=>{if(V.length>=500){toast('The list can hold up to 500 verses.');return}DW.verses=read();DW.verses.unshift({ref:'',text:'',themes:'hope',on:true});DWQ='';dwVerses(box);const f=box.querySelector('.dw-v [data-f=ref]');if(f)f.focus()};
 $('#dwvs').onclick=async()=>{const v=read().filter(x=>x.ref.trim()||x.text.trim());if(v.some(x=>x.ref.trim().length<3||x.text.trim().length<5)){toast('Each verse needs a reference and its words.');return}if(await dwSave({verses:v},'Verses saved.'))vDailyWord(true)};
 $('#dwvr').onclick=async()=>{if(!confirm('Replace your edited verses with the original list?'))return;if(await dwSave({reset:'verses'},'The original verses are back.'))vDailyWord(true)};
}
function dwSend(box){const can=dwCan(),W=DW.words;
 const opts=[['morning','Today\'s morning word'],['wed','Wednesday prayer and fasting'],['weekend','Happy weekend'],['satEve','Getting ready for Sunday']].concat(W.specials.map(s=>['sp:'+s.id,s.title]));
 box.innerHTML='<div class="card"><h3 style="margin-top:0">Look at a message, or send one now</h3><p class="mute">Messages go out by themselves; use this to check the words, or to send one again today. Sending from here goes to phones and the Community room only, never by email.</p>'+
 '<div class="row" style="gap:10px;flex-wrap:wrap"><div style="flex:1;min-width:220px"><label for="dwsk">Message</label><select id="dwsk">'+opts.map(o=>'<option value="'+esc(o[0])+'">'+esc(o[1])+'</option>').join('')+'</select></div><div><label for="dwsd">For the day</label><input type="date" id="dwsd" value="'+esc(DW.today)+'"></div></div>'+
 '<div id="dwsp" style="margin-top:12px"></div>'+
 '<label class="dw-ck"><input type="checkbox" id="dwsp1" checked><span><b>Phone notifications</b></span></label><label class="dw-ck"><input type="checkbox" id="dwsc1" checked><span><b>Community: Daily Word room</b></span></label>'+
 '<button class="btn" id="dwsgo"'+(can?'':' disabled')+'>Send now to everyone</button><p class="mute" style="font-size:.85rem">Sending uses today\'s verse and words, whatever day is chosen above for the preview.</p></div>';
 const prev=async()=>{try{const j=await api('/devotion/preview',{kind:$('#dwsk').value,date:$('#dwsd').value});$('#dwsp').innerHTML=dwMsgHTML(j.msg)+'<p class="mute" style="font-size:.85rem;margin:8px 0 0"><b>On the phone:</b> '+esc(j.push.title)+' · '+esc(j.push.body)+'</p>'}catch(e){$('#dwsp').innerHTML='<p>'+esc(e.message)+'</p>'}};
 $('#dwsk').onchange=prev;$('#dwsd').onchange=prev;prev();
 $('#dwsgo').onclick=async()=>{const push=$('#dwsp1').checked,community=$('#dwsc1').checked;if(!push&&!community){toast('Choose where to send it.');return}
  if(!confirm('Send "'+$('#dwsk').selectedOptions[0].textContent+'" now to everyone?'))return;
  const b=$('#dwsgo');b.disabled=true;try{const j=await api('/devotion/send',{kind:$('#dwsk').value,push,community});toast(j.sent.length?'Sent: '+j.sent.join(', ')+'.':'Nothing was sent. Check the channels in Times and channels.')}catch(e){toast(e.message)}b.disabled=false};
}
function dwLog(box){const L=DW.log,CH={push:'phones',community:'Community',website:'website',email:'email'};
 box.innerHTML='<div class="card"><h3 style="margin-top:0">History</h3>'+(L.length?'<table class="dw-log"><thead><tr><th>When</th><th>Message</th><th>Sent to</th><th>By</th></tr></thead><tbody>'+L.map(x=>'<tr><td>'+esc(new Date(x.at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))+'</td><td><b>'+esc(x.title)+'</b><br><small class="mute">'+esc(x.body)+'</small></td><td>'+esc((x.chan||'').split(',').filter(Boolean).map(c=>CH[c]||c).join(', ')||'nothing')+'</td><td>'+esc(x.by)+'</td></tr>').join('')+'</tbody></table>':'<p class="mute">Nothing has been sent yet. The first message goes out at its time.</p>')+'</div>';
}
