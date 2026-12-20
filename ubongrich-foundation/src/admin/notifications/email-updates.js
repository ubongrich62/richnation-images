// ================= Email updates (newsletter): people who ticked "send me updates", writing and sending updates, tracking (Cloudflare D1) =================
let NWT='overview',NWD=null,NWC='',NWF='all',NWS='active',NWQ='',NWSRC='',NWO=0,NWPV='desk',NWTM=0;
const NW_TOP=[['stories','Stories, outreach and impact'],['books','New books and audiobooks'],['volunteer','Volunteer events'],['appeals','Urgent appeals']];
const NW_SRC={footer:'Website footer',donation:'Donation form',pledge:'Pledge',book:'Book order',contact:'Contact form',volunteer:'Volunteer form',admin:'Added by the team',import:'Past donors'};
const NW_ST={active:'Subscribed',pending:'Waiting for them to confirm',unsub:'Unsubscribed',bounced:'Email address bounced',complained:'Marked as spam'};
const NW_CS={draft:'Draft',scheduled:'Scheduled',sending:'Sending',sent:'Sent',stopped:'Stopped'};
const NW_DES=[['letter','Letter','A warm personal letter with your words.'],['photo','Photo story','A big picture at the top, then the story.'],['appeal','Urgent appeal','Bold orange banner for an urgent need.'],['book','New book','For a new book or audiobook, with a cover.']];
const NW_RE={love:'Loved it',more:'Tell me more',meh:'Not for me'};
const nwN=v=>(+v||0).toLocaleString();
const nwPct=(a,b)=>b?Math.round((+a||0)/b*100)+'%':'-';
const nwDate=t=>t?new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'-';
const nwEd=()=>['owner','admin','manager','editor'].includes(ROLE);
const nwMg=()=>['owner','admin','manager'].includes(ROLE);
const nwBlank=()=>({id:'',subject:'',preheader:'',design:{tpl:'letter',heading:'',image:'',body:'',btnText:'',btnUrl:'',ps:'',signName:'UbongRich Foundation',sign:true},audience:{kind:'all',topic:'',source:'',of:''}});
const nwAud=a=>{a=a||{};return a.kind==='topic'?'People who chose: '+((NW_TOP.find(t=>t[0]===a.topic)||[])[1]||a.topic):a.kind==='source'?'Signed up from: '+(NW_SRC[a.source]||a.source):a.kind==='nonopeners'?'People who did not open an earlier update':a.kind==='engaged'?'People who opened or clicked in the last 90 days':a.kind==='new'?'People who joined in the last 30 days':'Everyone who is subscribed'};
async function vNews(quiet){
const tabs=[['overview','Overview'],['write','Write an update'],['sent','Sent updates'],['people','People'],['replies','Replies'],['settings','Settings']];
if(!quiet)$('#main').innerHTML='<div class="card"><h2>Email updates</h2><p class="mute">Loading...</p></div>';
const head='<div class="card nw-top"><div class="row" style="justify-content:space-between;align-items:center;gap:10px"><h2 style="margin:0">Email updates</h2><button class="btn ghost" id="nwrf">Refresh</button></div><p class="mute" style="margin:.4rem 0 .8rem">People who ticked "Send me updates" when giving, ordering a book, contacting us, volunteering or in the website footer. Write an update, send it to all of them, and see who received it, opened it, clicked, replied or ignored it.</p><div class="nw-tabs" role="tablist">'+tabs.map(t=>'<button type="button" role="tab" class="nw-tab'+(t[0]===NWT?' on':'')+'" data-nwt="'+t[0]+'">'+t[1]+'<span class="badge" data-nwb="'+t[0]+'" hidden></span></button>').join('')+'</div></div><div id="nwb"></div>';
$('#main').innerHTML=head;
$('#nwrf').onclick=()=>vNews(true);
document.querySelectorAll('[data-nwt]').forEach(b=>b.onclick=()=>{NWT=b.dataset.nwt;if(NWT!=='sent')NWC='';NWO=0;vNews(true)});
const box=$('#nwb');
try{await({overview:nwOverview,write:nwWrite,sent:nwSent,people:nwPeople,replies:nwReplies,settings:nwSettings}[NWT]||nwOverview)(box)}
catch(e){box.innerHTML='<div class="card"><p>'+esc(e.message)+'</p></div>'}}
function nwBars(rows,lab){const mx=Math.max(1,...rows.map(r=>+r[1]||0));return rows.length?'<div class="nw-bars">'+rows.map(r=>'<div class="nw-bar"><span>'+esc(lab?lab(r[0]):r[0])+'</span><i><b style="width:'+Math.round((+r[1]||0)/mx*100)+'%"></b></i><em>'+nwN(r[1])+'</em></div>').join('')+'</div>':'<p class="mute">Nothing yet.</p>'}
async function nwOverview(box){
const j=await api('/news/overview',{}),t=j.totals||{};
const b=document.querySelector('[data-nwb="replies"]');if(b&&j.unreadReplies){b.textContent=j.unreadReplies;b.hidden=false}
const tile=(v,l,h)=>'<div class="au-t"><b>'+nwN(v)+'</b><span>'+esc(l)+'</span>'+(h?'<small>'+esc(h)+'</small>':'')+'</div>';
// Opens are counted in UTC; Nigeria (West Africa Time) is UTC+1 all year.
const hrs=Array(24).fill(0);(j.hours||[]).forEach(r=>{hrs[(+r.h+1)%24]+=+r.n||0});
const dn=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'],dys=Array(7).fill(0);(j.days||[]).forEach(r=>{dys[+r.d]+=+r.n||0});
const opens=hrs.reduce((a,b)=>a+b,0),hl=h=>(h%12||12)+(h<12?' am':' pm');
const best=hrs.map((n,h)=>[h,n]).filter(x=>x[1]).sort((a,b)=>b[1]-a[1]).slice(0,3);
const bestDay=dys.map((n,d)=>[d,n]).filter(x=>x[1]).sort((a,b)=>b[1]-a[1])[0];
const mx=Math.max(1,...hrs);
const warn=[];
if(j.mailErr)warn.push('<b>An email could not be sent</b> ('+esc(nwDate(j.mailErr.at))+'). Resend said: '+esc(j.mailErr.why)+'<br>Most often the sending domain is not verified in Resend, or EMAIL_FROM does not use that domain. When it is fixed, press "Send me a test" under Write an update; a successful test clears this message.');if(!j.sending.configured)warn.push('<b>Sending is not set up yet.</b> Add the <code>RESEND_API_KEY</code> and <code>EMAIL_FROM</code> secrets in Cloudflare (Workers > ubongrich-foundation > Settings > Variables and Secrets).');
if(!j.sending.webhook)warn.push('<b>Delivery tracking is not switched on yet.</b> Opens, clicks and replies already work. To also see "delivered", bounces and spam reports: in Resend open Webhooks > Add Endpoint, paste <code>https://ubongrichfoundation.com/api/news/resend-webhook</code>, tick email.delivered, email.bounced, email.complained and email.opened, save, copy the Signing Secret, and add it in Cloudflare as the secret <code>RESEND_WEBHOOK_SECRET</code>.');
box.innerHTML=(warn.length?'<div class="card nw-warn">'+warn.map(w=>'<p>'+w+'</p>').join('')+'</div>':'')
+'<div class="card"><h3>Your list</h3><div class="au-g">'+tile(t.active,'Subscribed','will get your updates')+tile(t.pending,'Waiting to confirm','asked by email, or paying now')+tile(t.online,'Online now','came from an email, last 5 minutes')+tile(t.hot,'Keen readers','opened or clicked in 30 days')+tile(t.cold,'Gone quiet','no opens in 90 days')+tile(t.new30,'Joined this month','last 30 days')+tile(t.left30,'Left this month','unsubscribed, last 30 days')+tile(t.unsub,'Unsubscribed','in total')+tile(t.blocked,'Blocked','bounced or marked as spam')+'</div>'
+'<p class="mute" style="margin-top:10px">The free Resend plan sends about 100 emails a day and 3,000 a month. Bigger lists send over several days, or upgrade the Resend plan.</p></div>'
+'<div class="g2"><div class="card"><h3>Where people signed up</h3>'+nwBars((j.sources||[]).map(r=>[r.source,r.n]),s=>NW_SRC[s]||s||'Other')+'</div>'
+'<div class="card"><h3>What they want to hear about</h3>'+nwBars(NW_TOP.map(x=>[x[1],(j.topics||{})[x[0]]||0]))+'</div></div>'
+'<div class="card"><h3>Best time to send</h3>'+(opens?'<p>Most of your emails are opened around <b>'+best.map(x=>hl(x[0])).join(', ')+'</b> (Nigeria time)'+(bestDay?', and most on <b>'+dn[bestDay[0]]+'s</b>':'')+'. Send a little before then.</p><div class="nw-hours" aria-label="Opens by hour, Nigeria time">'+hrs.map((n,h)=>'<i title="'+hl(h)+': '+n+' opens" style="height:'+Math.max(3,Math.round(n/mx*100))+'%"></i>').join('')+'</div><div class="nw-hl"><span>12 am</span><span>6 am</span><span>12 pm</span><span>6 pm</span><span>11 pm</span></div>':'<p class="mute">After your first updates are opened, this shows the hours and days your readers open emails most.</p>')+'</div>'
+'<div class="card"><h3>New subscribers, last 30 days</h3>'+((j.growth||[]).length?nwBars(j.growth.map(r=>[r.day,r.n]),d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short'})):'<p class="mute">Nobody confirmed in the last 30 days yet.</p>')+'</div>';}
// ---------- write
function nwV(id){const e=$('#'+id);return e?e.value:''}
function nwRead(){const d=NWD;d.subject=nwV('nws').trim();d.preheader=nwV('nwpre').trim();const g=d.design;g.heading=nwV('nwh');g.body=nwV('nwbody');g.btnText=nwV('nwbt').trim();g.btnUrl=nwV('nwbu').trim();g.ps=nwV('nwps');g.signName=nwV('nwsn');g.sign=!!($('#nwsg')&&$('#nwsg').checked);const im=nwV('nwil').trim();if(/^https:\/\//.test(im))g.image=im;else if(!/^media:/.test(g.image))g.image='';
const a=nwV('nwaud');d.audience=a.startsWith('topic:')?{kind:'topic',topic:a.slice(6)}:a.startsWith('source:')?{kind:'source',source:a.slice(7)}:a.startsWith('non:')?{kind:'nonopeners',of:a.slice(4)}:{kind:a||'all'};return d}
async function nwWrite(box){
if(!NWD)NWD=nwBlank();const d=NWD,g=d.design,ro=!nwEd();
const audv=d.audience.kind==='topic'?'topic:'+d.audience.topic:d.audience.kind==='source'?'source:'+d.audience.source:d.audience.kind==='nonopeners'?'non:'+d.audience.of:d.audience.kind;
const opt=(v,l)=>'<option value="'+esc(v)+'"'+(v===audv?' selected':'')+'>'+esc(l)+'</option>';
const quick=[['Give now','/#donate'],['Our books','/#books'],['Volunteer','/#volunteer'],['Read our stories','/#stories'],['Contact us','/#contact']];
box.innerHTML='<div class="nw-w"><div class="card nw-form">'
+(d.id?'<p class="mute" style="margin-top:0">Editing a saved draft. <button class="btn ghost" id="nwnew" type="button">Start a new one</button></p>':'')
+'<div id="nwfb" hidden></div>'+'<h3 style="margin-top:0">1. Choose a design</h3><div class="nw-des">'+NW_DES.map(x=>'<label class="nw-dc'+(g.tpl===x[0]?' on':'')+'"><input type="radio" name="nwtpl" value="'+x[0]+'"'+(g.tpl===x[0]?' checked':'')+'><b>'+x[1]+'</b><small>'+x[2]+'</small></label>').join('')+'</div>'+'<p class="mute nw-hint">When "Inbox-friendly emails" is on (Settings), updates keep this design and our logo but leave out the open-tracking picture and reaction buttons, to help them reach the main inbox, not Promotions. The preview shows exactly what people get.</p>'
+'<h3>2. Write it</h3>'
+'<label>Subject line (what people see in their inbox)<input id="nws" maxlength="150" value="'+esc(d.subject)+'" placeholder="e.g. {{name}}, see what your gift did in Akwa Ibom"></label>'
+'<label>Preview text (the short grey line after the subject, optional)<input id="nwpre" maxlength="200" value="'+esc(d.preheader)+'" placeholder="e.g. 120 children got school bags this month"></label>'
+'<label>Heading<input id="nwh" maxlength="160" value="'+esc(g.heading)+'" placeholder="e.g. Thank you for standing with us"></label>'
+'<div class="nw-img"><span class="lab">Picture (optional)</span>'+(g.image?'<img id="nwimg" alt="" src="'+esc(g.image.startsWith('media:')?'/api/media/'+g.image.slice(6)+'?w=320':g.image)+'">':'')+'<div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn ghost" style="cursor:pointer">Upload a picture<input type="file" id="nwif" accept="image/*" hidden></label><input id="nwil" placeholder="or paste a picture link (https://...)" value="'+esc(g.image.startsWith('media:')?'':g.image)+'" style="flex:1;min-width:180px">'+(g.image?'<button type="button" class="btn ghost" id="nwix">Remove picture</button>':'')+'</div></div>'
+'<label>Your message<textarea id="nwbody" rows="12" maxlength="20000" placeholder="Dear {{name}},\n\nWrite your update here...">'+esc(g.body)+'</textarea></label>'
+'<p class="mute nw-hint">Tips: leave an empty line between paragraphs. Start a line with "- " for a list. <b>**words**</b> makes words bold. <b>[text](https://link)</b> makes a link. <b>{{name}}</b> becomes each person\'s first name ("friend" if we do not know it).</p>'
+'<div class="g2"><label>Button text (optional)<input id="nwbt" maxlength="60" value="'+esc(g.btnText)+'" placeholder="e.g. Give now"></label><label>Button link<input id="nwbu" maxlength="1000" value="'+esc(g.btnUrl)+'" placeholder="https://ubongrichfoundation.com/#donate"></label></div>'
+'<div class="row nw-quick" style="gap:6px;flex-wrap:wrap"><span class="mute">Quick links:</span>'+quick.map(q=>'<button type="button" class="btn ghost" data-nwq="'+q[1]+'" data-nwqt="'+esc(q[0])+'">'+esc(q[0])+'</button>').join('')+'</div>'
+'<label>P.S. (optional, shown after the message)<textarea id="nwps" rows="2" maxlength="600">'+esc(g.ps)+'</textarea></label>'
+'<div class="g2"><label>Signed by<input id="nwsn" maxlength="80" value="'+esc(g.signName)+'"></label><label class="nw-ck" style="align-self:end"><input type="checkbox" id="nwsg"'+(g.sign?' checked':'')+'> Show the signature</label></div>'
+'<h3>3. Who gets it</h3><label>Send to<select id="nwaud">'+opt('all','Everyone who is subscribed')+NW_TOP.map(t=>opt('topic:'+t[0],'People who chose: '+t[1])).join('')+Object.keys(NW_SRC).map(s=>opt('source:'+s,'Signed up from: '+NW_SRC[s])).join('')+opt('engaged','Keen readers (opened or clicked in the last 90 days)')+opt('new','New people (joined in the last 30 days)')+(d.audience.kind==='nonopeners'?opt('non:'+d.audience.of,'People who did not open the earlier update'):'')+'</select></label>'
+'<p id="nwcnt" class="nw-cnt">Counting...</p>'
+(ro?'<p class="mute">You can look but not send (view-only access).</p>':'<h3>4. Check and send</h3><div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn ghost" id="nwsave" type="button">Save draft</button><input id="nwto" type="email" placeholder="Test to (blank = your email)" style="flex:1;min-width:160px"><button class="btn ghost" id="nwtest" type="button">Send me a test</button></div>'
+'<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn" id="nwgo" type="button">Send now</button><span class="mute">or</span><input type="datetime-local" id="nwat"><button class="btn ghost" id="nwsch" type="button">Schedule</button></div><p class="mute" style="font-size:.82rem">Every email gets an unsubscribe link, and Gmail and Yahoo show a one-click unsubscribe button. Please send a test first and check it on your phone.</p>')
+'</div><div class="card nw-pv"><div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">Preview</h3><div class="row" style="gap:6px"><button type="button" class="btn ghost'+(NWPV==='desk'?' on':'')+'" data-nwpv="desk">Computer</button><button type="button" class="btn ghost'+(NWPV==='phone'?' on':'')+'" data-nwpv="phone">Phone</button></div></div><p class="mute" style="font-size:.82rem">Shown with a sample name (Grace). Links do not work in the preview.</p><div class="nw-frame '+NWPV+'"><iframe id="nwfr" title="Email preview" sandbox=""></iframe></div></div></div>';
const pv=async()=>{nwRead();try{const r=await api('/news/preview',{design:d.design,preheader:d.preheader});const f=$('#nwfr');if(f)f.srcdoc=r.html}catch(e){}};
const cnt=async()=>{nwRead();const c=$('#nwcnt');try{const r=await api('/news/count',{audience:d.audience});if(c)c.innerHTML='<b>'+nwN(r.n)+'</b> '+(r.n===1?'person':'people')+' will get this update.'}catch(e){if(c)c.textContent=e.message}};
const later=()=>{clearTimeout(NWTM);NWTM=setTimeout(pv,900)};
box.querySelectorAll('input,textarea').forEach(e=>{if(e.type!=='file'&&e.id!=='nwto'&&e.id!=='nwat')e.addEventListener('input',later)});
nwFreeBooksPick();box.querySelectorAll('[name=nwtpl]').forEach(r=>r.onchange=()=>{nwRead();g.tpl=r.value;box.querySelectorAll('.nw-dc').forEach(l=>l.classList.toggle('on',l.contains(r)));pv()});
box.querySelectorAll('[data-nwq]').forEach(b=>b.onclick=()=>{$('#nwbu').value=location.origin.replace(/\/admin.*$/,'')+b.dataset.nwq;if(!$('#nwbt').value)$('#nwbt').value=b.dataset.nwqt;pv()});
box.querySelectorAll('[data-nwpv]').forEach(b=>b.onclick=()=>{NWPV=b.dataset.nwpv;const fr=box.querySelector('.nw-frame');fr.className='nw-frame '+NWPV;box.querySelectorAll('[data-nwpv]').forEach(x=>x.classList.toggle('on',x===b))});
$('#nwaud').onchange=cnt;
if($('#nwnew'))$('#nwnew').onclick=()=>{NWD=nwBlank();nwWrite(box)};
$('#nwif').onchange=async e=>{const f=e.target.files[0];if(!f)return;toast('Uploading the picture...');try{nwRead();const id=await upload(f);g.image='media:'+id;nwWrite(box)}catch(err){toast(err.message||'The picture could not be uploaded.')}};
if($('#nwix'))$('#nwix').onclick=()=>{nwRead();g.image='';$('#nwil').value='';nwWrite(box)};
$('#nwil').addEventListener('change',()=>{const v=$('#nwil').value.trim();if(!v||/^https:\/\//.test(v)){g.image=v;nwWrite(box)}else toast('Please paste a link that starts with https://')});
const save=async()=>{nwRead();const r=await api('/news/save',{id:d.id,subject:d.subject,preheader:d.preheader,design:d.design,audience:d.audience});d.id=r.id;return r.id};
const busy=(b,on)=>{if(b){b.disabled=on}};
if(!ro){
$('#nwsave').onclick=async e=>{busy(e.target,true);try{await save();toast('Draft saved. Find it under Sent updates.')}catch(err){toast(err.message)}busy(e.target,false)};
$('#nwtest').onclick=async e=>{busy(e.target,true);try{nwRead();const r=await api('/news/test',{to:nwV('nwto').trim(),subject:d.subject,preheader:d.preheader,design:d.design});toast('Test sent to '+r.to+'. Check the inbox (and spam folder).')}catch(err){toast(err.message)}busy(e.target,false)};
$('#nwgo').onclick=async e=>{nwRead();if(d.subject.length<3){toast('Please write a subject line.');$('#nws').focus();return}
let n=0;try{n=(await api('/news/count',{audience:d.audience})).n}catch(_){}
if(!n){toast('Nobody matches the chosen group yet.');return}
if(!confirm('Send "'+d.subject+'" to '+nwN(n)+' '+(n===1?'person':'people')+' now?\n\nThis cannot be undone, but you can stop it while it is still sending.'))return;
busy(e.target,true);try{const id=await save();const r=await api('/news/send',{id});toast('Sending to '+nwN(r.total)+' people. You can watch it here.');NWD=null;NWT='sent';NWC=id;vNews(true)}catch(err){toast(err.message);busy(e.target,false)}};
$('#nwsch').onclick=async e=>{nwRead();const v=nwV('nwat');if(!v){toast('Please choose a date and time first.');$('#nwat').focus();return}
const at=new Date(v).getTime();if(!(at>Date.now()+90e3)){toast('Please choose a time at least 2 minutes from now.');return}
busy(e.target,true);try{const id=await save();await api('/news/send',{id,at});toast('Scheduled for '+nwDate(at)+'.');NWD=null;NWT='sent';NWC=id;vNews(true)}catch(err){toast(err.message);busy(e.target,false)}};}
pv();cnt();}
// ---------- sent updates
async function nwSent(box){
if(NWC)return nwCamp(box,NWC);
const j=await api('/news/camps',{offset:NWO}),L=j.camps||[];
box.innerHTML='<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">Sent updates and drafts</h3>'+(nwEd()?'<button class="btn" id="nwnw" type="button">Write a new update</button>':'')+'</div>'
+(L.length?'<div class="scroll"><table><thead><tr><th>Update</th><th>Status</th><th>When</th><th>Sent to</th><th>Delivered</th><th>Opened</th><th>Clicked</th><th>Replies</th><th>Unsubscribed</th></tr></thead><tbody>'+L.map(c=>{const s=c.stats||{},sent=s.sent||0;return '<tr class="nw-row" data-nwc="'+esc(c.id)+'" tabindex="0"><td><b>'+esc(c.subject||'(no subject)')+'</b><br><small class="mute">'+esc(nwAud(c.audience))+'</small></td><td><span class="pill nw-'+esc(c.status)+'">'+esc(NW_CS[c.status]||c.status)+'</span>'+(c.err?'<br><small class="nw-err">'+esc(c.err)+'</small>':'')+'</td><td>'+esc(nwDate(c.status==='scheduled'?c.sched:(c.started||c.created)))+'</td><td>'+nwN(c.total||s.total)+(s.waiting?'<br><small class="mute">'+nwN(s.waiting)+' waiting</small>':'')+'</td><td>'+nwPct(s.delivered,sent)+'</td><td>'+nwPct(s.opened,sent)+'</td><td>'+nwPct(s.clicked,sent)+'</td><td>'+nwN(s.replied)+'</td><td>'+nwN(s.unsubs)+'</td></tr>'}).join('')+'</tbody></table></div>':'<p class="mute">No updates yet. Write your first one.</p>')
+'<div class="row" style="gap:8px;margin-top:10px">'+(NWO>0?'<button class="btn ghost" id="nwpv">Newer</button>':'')+(L.length===30?'<button class="btn ghost" id="nwnx">Older</button>':'')+'</div></div>';
if($('#nwnw'))$('#nwnw').onclick=()=>{NWD=nwBlank();NWT='write';vNews(true)};
box.querySelectorAll('[data-nwc]').forEach(r=>{const go=()=>{NWC=r.dataset.nwc;NWF='all';NWO=0;nwSent(box)};r.onclick=go;r.onkeydown=e=>{if(e.key==='Enter')go()}});
if($('#nwpv'))$('#nwpv').onclick=()=>{NWO=Math.max(0,NWO-30);nwSent(box)};if($('#nwnx'))$('#nwnx').onclick=()=>{NWO+=30;nwSent(box)};}
async function nwCamp(box,id){
const j=await api('/news/camp',{id,filter:NWF,offset:NWO}),c=j.camp,s=j.stats||{},sent=s.sent||0,ed=nwEd();
const step=(l,v,of,h)=>'<div class="nw-st"><b>'+nwN(v)+'</b><span>'+esc(l)+'</span><small>'+(of!=null?nwPct(v,of)+' ':'')+esc(h||'')+'</small></div>';
const FL=[['all','Everyone'],['opened','Opened'],['notopened','Did not open (ignored)'],['clicked','Clicked a link'],['reacted','Reacted'],['replied','Wrote back'],['online','Online now'],['bounced','Bounced or spam'],['failed','Could not send'],['waiting','Still waiting to send']];
const pst=p=>p.complained?'<span class="nw-err">Marked as spam</span>':p.bounced?'<span class="nw-err">Bounced</span>':p.status==='failed'?'<span class="nw-err">Could not send</span>'+(p.err?'<br><small>'+esc(p.err)+'</small>':''):p.status==='queued'||p.status==='claim'?'Waiting':p.status==='cancelled'?'Stopped':p.status==='skipped'?'Skipped':p.delivered_at?'Delivered':'Sent';
box.innerHTML='<div class="card"><button class="btn ghost" id="nwbk" type="button">Back to all updates</button>'
+'<h3 style="margin:.8rem 0 .2rem">'+esc(c.subject||'(no subject)')+'</h3><p class="mute" style="margin:0 0 8px"><span class="pill nw-'+esc(c.status)+'">'+esc(NW_CS[c.status]||c.status)+'</span> '+esc(nwAud(c.audience))+' · '+(c.status==='scheduled'?'goes out '+esc(nwDate(c.sched)):c.started?'started '+esc(nwDate(c.started)):'created '+esc(nwDate(c.created)))+(c.finished?' · finished '+esc(nwDate(c.finished)):'')+(c.by?' · by '+esc(c.by):'')+'</p>'
+(c.err?'<p class="nw-warn" style="padding:8px 10px">'+esc(c.err)+'</p>':'')
+'<div class="row" style="gap:8px;flex-wrap:wrap">'
+(ed&&['draft','scheduled'].includes(c.status)?'<button class="btn" id="nwedit" type="button">'+(c.status==='scheduled'?'Change or send now':'Open the draft')+'</button>':'')
+(ed&&['scheduled','sending'].includes(c.status)?'<button class="btn ghost" id="nwstop" type="button">'+(c.status==='sending'?'Stop sending':'Cancel the schedule')+'</button>':'')
+(ed&&c.status==='draft'?'<button class="btn ghost" id="nwdel" type="button">Delete draft</button>':'')
+(ed?'<button class="btn ghost" id="nwcopy" type="button">Use again</button>':'')
+(ed&&sent&&(sent-(s.opened||0))>0&&['sent','stopped','sending'].includes(c.status)?'<button class="btn ghost" id="nwre" type="button">Send again to the '+nwN(sent-(s.opened||0))+' who did not open</button>':'')
+'</div></div>'
+(c.status!=='draft'&&c.status!=='scheduled'?'<div class="card"><h3>How it did</h3><div class="nw-funnel">'+step('Sent',sent,null,'of '+nwN(c.total))+step('Delivered',s.delivered,sent,'')+step('Opened',s.opened,sent,'')+step('Clicked',s.clicked,sent,'')+step('Wrote back',s.replied,sent,'')+step('Did not open',Math.max(0,sent-(s.opened||0)),sent,'')+'</div>'
+'<div class="nw-funnel sm">'+step('Waiting to send',s.waiting,null,'')+step('Could not send',s.failed,null,'')+step('Bounced',s.bounced,null,'')+step('Marked as spam',s.complained,null,'')+step('Unsubscribed',s.unsubs,null,'')+step('Loved it',s.love,null,'')+step('Tell me more',s.more,null,'')+step('Not for me',s.meh,null,'')+'</div>'
+'<p class="mute" style="font-size:.82rem">"Delivered", bounces and spam reports need the Resend webhook (see Overview). Some email apps (for example Apple Mail) open pictures by themselves, so opens can be a little higher than real readers. Clicks and replies are exact.</p></div>':'')
+((j.links||[]).length?'<div class="card"><h3>Links people clicked</h3>'+nwBars(j.links.map(l=>[l.url,l.clicks]))+'</div>':'')
+((j.replies||[]).length?'<div class="card"><h3>What people wrote back</h3>'+j.replies.map(r=>'<div class="nw-rep"><b>'+esc(r.name||r.email)+'</b> <a href="mailto:'+esc(r.email)+'">'+esc(r.email)+'</a> <small class="mute">'+esc(nwDate(r.at))+'</small><p>'+esc(r.text)+'</p></div>').join('')+'</div>':'')
+(c.status!=='draft'&&c.status!=='scheduled'?'<div class="card"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><h3 style="margin:0">People</h3><select id="nwflt">'+FL.map(f=>'<option value="'+f[0]+'"'+(f[0]===j.filter?' selected':'')+'>'+f[1]+'</option>').join('')+'</select></div>'
+((j.people||[]).length?'<div class="scroll"><table><thead><tr><th>Person</th><th>Email status</th><th>Opened</th><th>Clicks</th><th>Reaction</th><th>Wrote back</th></tr></thead><tbody>'+j.people.map(p=>'<tr><td>'+(p.online?'<span class="au-dot on" title="Online now"></span>':'')+'<b>'+esc(p.name||'')+'</b>'+(p.name?'<br>':'')+'<small>'+esc(p.email)+'</small>'+(p.sub!=='active'?'<br><small class="mute">'+esc(NW_ST[p.sub]||p.sub)+'</small>':'')+'</td><td>'+pst(p)+'</td><td>'+(p.opened_at?esc(nwDate(p.opened_at))+(p.opens>1?'<br><small class="mute">'+nwN(p.opens)+' times</small>':''):'<span class="mute">Not yet</span>')+'</td><td>'+nwN(p.clicks)+'</td><td>'+esc(NW_RE[p.reaction]||'')+'</td><td>'+(p.replied?'Yes':'')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="mute">Nobody in this group.</p>')
+'<div class="row" style="gap:8px;margin-top:10px">'+(NWO>0?'<button class="btn ghost" id="nwpp">Previous 100</button>':'')+((j.people||[]).length===100?'<button class="btn ghost" id="nwpn">Next 100</button>':'')+'</div></div>':'');
$('#nwbk').onclick=()=>{NWC='';NWO=0;nwSent(box)};
const toWrite=(o)=>{NWD=o;NWT='write';NWC='';vNews(true)};
const dsg=Object.assign(nwBlank().design,c.design||{});
if($('#nwedit'))$('#nwedit').onclick=()=>toWrite({id:c.id,subject:c.subject||'',preheader:c.preheader||'',design:dsg,audience:Object.assign({kind:'all'},c.audience||{})});
if($('#nwcopy'))$('#nwcopy').onclick=()=>toWrite({id:'',subject:c.subject||'',preheader:c.preheader||'',design:dsg,audience:Object.assign({kind:'all'},c.audience||{})});
if($('#nwre'))$('#nwre').onclick=()=>toWrite({id:'',subject:c.subject||'',preheader:c.preheader||'',design:dsg,audience:{kind:'nonopeners',of:c.id}});
if($('#nwstop'))$('#nwstop').onclick=async()=>{if(!confirm(c.status==='sending'?'Stop sending? People who already got it keep it; nobody else will get it.':'Cancel the schedule? It goes back to a draft.'))return;try{await api('/news/cancel',{id:c.id});toast(c.status==='sending'?'Stopped.':'Schedule cancelled. It is a draft again.');nwCamp(box,id)}catch(e){toast(e.message)}};
if($('#nwdel'))$('#nwdel').onclick=async()=>{if(!confirm('Delete this draft?'))return;try{await api('/news/cancel',{id:c.id,remove:true});toast('Draft deleted.');NWC='';nwSent(box)}catch(e){toast(e.message)}};
if($('#nwflt'))$('#nwflt').onchange=e=>{NWF=e.target.value;NWO=0;nwCamp(box,id)};
if($('#nwpp'))$('#nwpp').onclick=()=>{NWO=Math.max(0,NWO-100);nwCamp(box,id)};if($('#nwpn'))$('#nwpn').onclick=()=>{NWO+=100;nwCamp(box,id)};}
// ---------- people
async function nwPeople(box){
const j=await api('/news/subs',{seg:NWS,q:NWQ,source:NWSRC,offset:NWO}),L=j.subs||[],ed=nwEd(),mg=nwMg();
const SG=[['active','Subscribed'],['online','Online now'],['hot','Keen readers (opened or clicked in 30 days)'],['cold','Gone quiet (no opens in 90 days)'],['pending','Waiting to confirm'],['unsub','Unsubscribed'],['blocked','Bounced or marked as spam'],['all','Everyone']];
box.innerHTML=(ed?'<div class="card"><h3 style="margin-top:0">Add a person</h3><p class="mute">Only add people who asked to get our emails (for example on a paper sign-up sheet at an event).</p><form id="nwadd" class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><label style="flex:1;min-width:200px">Email<input name="email" type="email" required maxlength="200"></label><label style="flex:1;min-width:160px">Name (optional)<input name="name" maxlength="100"></label><label class="nw-ck" style="flex-basis:100%"><input type="checkbox" name="agreed" required> This person agreed to get email updates from us.</label><button class="btn">Add</button></form></div>':'')
+'<div class="card"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><select id="nwseg">'+SG.map(s=>'<option value="'+s[0]+'"'+(s[0]===j.seg?' selected':'')+'>'+s[1]+'</option>').join('')+'</select><select id="nwsrc"><option value="">From anywhere</option>'+Object.keys(NW_SRC).map(s=>'<option value="'+s+'"'+(s===NWSRC?' selected':'')+'>'+NW_SRC[s]+'</option>').join('')+'</select><input id="nwq" type="search" placeholder="Search email or name" value="'+esc(NWQ)+'" style="flex:1;min-width:160px">'
+(mg?'<button class="btn ghost" id="nwexp" type="button">Download list (CSV)</button><button class="btn ghost" id="nwimp" type="button">Add past donors who said yes</button>':'')+'</div>'
+'<p class="mute">'+nwN(j.count)+' '+(j.count===1?'person':'people')+'</p>'
+(L.length?'<div class="scroll"><table><thead><tr><th>Person</th><th>Status</th><th>Signed up from</th><th>Joined</th><th>Emails got</th><th>Opens</th><th>Clicks</th><th>Last opened</th>'+(ed?'<th></th>':'')+'</tr></thead><tbody>'+L.map(r=>'<tr><td>'+(r.online?'<span class="au-dot on" title="Online now"></span>':'')+'<b>'+esc(r.name||'')+'</b>'+(r.name?'<br>':'')+'<small>'+esc(r.email)+'</small>'+(r.topics&&r.topics.length&&r.topics.length<4?'<br><small class="mute">Only: '+esc(r.topics.map(t=>(NW_TOP.find(x=>x[0]===t)||[0,t])[1]).join(', '))+'</small>':'')+'</td><td>'+esc(NW_ST[r.status]||r.status)+(r.status==='unsub'&&r.unsub_why?'<br><small class="mute">'+esc({by_team:'by the team',one_click:'one-click button in the inbox',too_many:'too many emails',not_relevant:'not relevant to them',never_asked:'says they never asked',other:'other reason',spam_report:'spam report'}[r.unsub_why]||r.unsub_why)+'</small>':'')+'</td><td>'+esc(NW_SRC[r.source]||r.source||'')+'</td><td>'+esc(nwDate(r.confirmed||r.created))+'</td><td>'+nwN(r.sent)+'</td><td>'+nwN(r.opens)+'</td><td>'+nwN(r.clicks)+'</td><td>'+esc(r.last_open?auAgo(r.last_open):'Never')+'</td>'
+(ed?'<td style="white-space:nowrap">'+(r.status==='active'?'<button class="btn ghost" data-nwu="'+r.id+'">Unsubscribe</button>':r.status==='unsub'||r.status==='pending'?'<button class="btn ghost" data-nwa="'+r.id+'" data-st="'+r.status+'">'+(r.status==='pending'?'Mark confirmed':'Subscribe again')+'</button>':'')+' <button class="btn ghost" data-nwr="'+r.id+'">Remove</button></td>':'')+'</tr>').join('')+'</tbody></table></div>':'<p class="mute">Nobody here yet.</p>')
+'<div class="row" style="gap:8px;margin-top:10px">'+(NWO>0?'<button class="btn ghost" id="nwpp">Previous 50</button>':'')+(L.length===50?'<button class="btn ghost" id="nwpn">Next 50</button>':'')+'</div></div>';
const go=()=>nwPeople(box);
$('#nwseg').onchange=e=>{NWS=e.target.value;NWO=0;go()};$('#nwsrc').onchange=e=>{NWSRC=e.target.value;NWO=0;go()};
let qt=0;$('#nwq').oninput=e=>{clearTimeout(qt);qt=setTimeout(()=>{NWQ=e.target.value.trim();NWO=0;go().then(()=>{const q=$('#nwq');if(q){q.focus();q.setSelectionRange(q.value.length,q.value.length)}})},500)};
if($('#nwpp'))$('#nwpp').onclick=()=>{NWO=Math.max(0,NWO-50);go()};if($('#nwpn'))$('#nwpn').onclick=()=>{NWO+=50;go()};
const f=$('#nwadd');if(f)f.onsubmit=async e=>{e.preventDefault();try{await api('/news/sub',{email:f.email.value.trim(),name:f.name.value.trim(),agreed:f.agreed.checked});toast('Added. They will get your next update.');NWS='active';go()}catch(err){toast(err.message)}};
box.querySelectorAll('[data-nwu]').forEach(b=>b.onclick=async()=>{if(!confirm('Unsubscribe this person? They will get no more updates.'))return;try{await api('/news/sub',{id:b.dataset.nwu,status:'unsub'});toast('Unsubscribed.');go()}catch(e){toast(e.message)}});
box.querySelectorAll('[data-nwa]').forEach(b=>b.onclick=async()=>{if(b.dataset.st==='unsub'&&!confirm('Only do this if the person asked to get our emails again. Continue?'))return;try{await api('/news/sub',{id:b.dataset.nwa,status:'active'});toast('Done. They are subscribed.');go()}catch(e){toast(e.message)}});
box.querySelectorAll('[data-nwr]').forEach(b=>b.onclick=async()=>{if(!confirm('Remove this person and their email history completely? This cannot be undone.'))return;try{await api('/news/sub',{id:b.dataset.nwr,remove:true});toast('Removed.');go()}catch(e){toast(e.message)}});
if($('#nwexp'))$('#nwexp').onclick=async()=>{try{const r=await api('/news/export',{});const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+r.csv],{type:'text/csv'}));a.download='email-updates-'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000);toast(nwN(r.rows)+' people downloaded. Keep this file private.')}catch(e){toast(e.message)}};
if($('#nwimp'))$('#nwimp').onclick=async e=>{if(!confirm('Add donors who ticked "send me Foundation updates" on earlier donations? People already on the list are skipped.'))return;e.target.disabled=true;try{const r=await api('/news/import',{});toast('Found '+nwN(r.found)+' donors who said yes; '+nwN(r.added)+' new people added.');go()}catch(err){toast(err.message);e.target.disabled=false}};}
// ---------- replies
async function nwReplies(box){
const j=await api('/news/replies',{}),L=j.replies||[],un=L.filter(r=>!r.seen).length;
box.innerHTML='<div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h3 style="margin:0">Replies from readers</h3>'+(un?'<button class="btn ghost" id="nwseen" type="button">Mark all as read</button>':'')+'</div><p class="mute">Written with "Write back to us" in an email. Replies sent straight from someone\'s email app go to info@ubongrichfoundation.com instead.</p>'
+(L.length?L.map(r=>'<div class="nw-rep'+(r.seen?'':' new')+'"><b>'+esc(r.name||r.email)+'</b> <a href="mailto:'+esc(r.email)+'">'+esc(r.email)+'</a> <small class="mute">'+esc(nwDate(r.at))+(r.subject?' · about "'+esc(r.subject)+'"':'')+'</small><p>'+esc(r.text)+'</p></div>').join(''):'<p class="mute">No replies yet.</p>')+'</div>';
if($('#nwseen'))$('#nwseen').onclick=async()=>{try{await api('/news/replies',{seen:true});vNews(true)}catch(e){toast(e.message)}};}
// ---------- settings
async function nwSettings(box){
const j=await api('/news/settings',{}),s=j.settings||{},mg=nwMg();
box.innerHTML='<div class="card"><h3 style="margin-top:0">Settings</h3><form id="nwset">'
+'<label>Sender name (shown in the inbox)<input name="fromName" maxlength="60" value="'+esc(s.fromName)+'"></label>'
+'<label class="nw-ck"><input type="checkbox" name="inbox"'+(s.inbox!==false?' checked':'')+'> Inbox-friendly emails (recommended)</label>'
+'<p class="mute nw-hint">Updates keep our logo, colours and the design you choose, but leave out the hidden open-tracking picture and the row of reaction buttons, and invite people to reply. This gives the best chance of reaching the main inbox instead of Promotions. Opens are not counted in this mode; clicks still are. For the best chance, use one picture and one button, and few links.</p>'
+'<label>Most update emails a day (0 = no limit)<input name="dayCap" type="number" min="0" max="100000" step="1" value="'+esc(s.dayCap==null?80:s.dayCap)+'"></label>'
+'<p class="mute nw-hint">The free Resend plan sends about 100 emails a day in total. Updates stop at this number each day and carry on by themselves the next day, so book, receipt and donation emails always have room. Raise it only on a paid email plan.</p>'
+'<label class="nw-ck"><input type="checkbox" name="welcomeOn"'+(s.welcomeOn?' checked':'')+'> Send a welcome email when someone joins</label>'
+'<label>Welcome email subject<input name="welcomeSubject" maxlength="150" value="'+esc(s.welcomeSubject)+'"></label>'
+'<label>Welcome email message<textarea name="welcomeBody" rows="8" maxlength="5000">'+esc(s.welcomeBody)+'</textarea></label>'
+'<p class="mute nw-hint">{{name}} becomes the person\'s first name. The same formatting tips as "Write an update" work here.</p>'
+(mg?'<button class="btn">Save settings</button>':'<p class="mute">Only the owner, admins and managers can change these settings.</p>')+'</form></div>';
const f=$('#nwset');f.onsubmit=async e=>{e.preventDefault();if(!mg)return;try{await api('/news/settings',{save:true,fromName:f.fromName.value,inbox:f.inbox.checked,dayCap:+f.dayCap.value||0,welcomeOn:f.welcomeOn.checked,welcomeSubject:f.welcomeSubject.value,welcomeBody:f.welcomeBody.value});toast('Settings saved.')}catch(err){toast(err.message)}};}

// ---- Free-book offer email (Books > "Email this free offer", or the picker at the top of "Write an update").
// Fills in the book's cover, the reason it is free and the exact end time (Nigeria time); the button opens that book.
function nwFromBook(b){if(!b)return;const d=nwBlank(),end=new Date(+b.promoUntilMs),r=String(b.promoReason||'a special day').trim();
let ends='';try{ends=end.toLocaleString('en-GB',{timeZone:'Africa/Lagos',weekday:'long',day:'numeric',month:'long',hour:'numeric',minute:'2-digit',hour12:true}).replace(' at ',', ')+' (Nigeria time)'}catch(_){ends=end.toLocaleString()}
const fm=[b.promoSoft!==false&&(+b.softPrice>0||b.softFree)?'e-book':'',b.promoAudio&&b.audioOn?'audiobook':''].filter(Boolean).join(' and ')||'e-book';
d.subject=r+': "'+b.title+'" is free until '+end.toLocaleDateString('en-GB',{timeZone:'Africa/Lagos',day:'numeric',month:'long'});
d.preheader='A gift from us to you. Get your free copy before '+ends+'.';
d.design.tpl='book';d.design.heading='"'+b.title+'" is free for '+r;if(/^(media:|https:)/.test(b.cover||''))d.design.image=b.cover;
d.design.body='Dear {{name}},\n\nTo mark **'+r+'**, we are giving away the '+fm+' of **'+b.title+'**'+(b.author?' by '+b.author:'')+', free of charge.'+(b.promoNote?'\n\n'+String(b.promoNote).trim():'')+'\n\n**This offer ends on '+ends+'.** After that, the normal price comes back.\n\nTap the button below, leave your name and email, and your copy is on its way. Please share this with someone who would love it.';
d.design.btnText='Get your free copy';d.design.btnUrl=location.origin+'/?bk='+encodeURIComponent(b.id)+'#books';d.design.ps='Know someone who needs hope today? Forward this email to them.';
d.audience={kind:'topic',topic:'books',source:'',of:''};
NWD=d;NWT='write';NWC='';if(location.hash==='#newsletter')vNews(true);else location.hash='#newsletter';toast('The free-book email is ready. Check it, then send or schedule it.')}
async function nwFreeBooksPick(){const box=document.getElementById('nwfb');if(!box)return;try{const v=(await get(ref(rt,'site/books/items'))).val()||{},now=Date.now(),L=Object.entries(v).map(([id,b])=>({id,...b})).filter(b=>b.promoOn&&b.title&&+b.promoUntilMs>now&&b.active!==false);if(!L.length)return;
box.className='nw-fb';box.innerHTML='<b>A book is free right now.</b> Fill in this update with its cover, reason and end time: <select id="nwfbs">'+L.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.title)+' ('+esc(b.promoReason||'')+')</option>').join('')+'</select> <button type="button" class="btn sm" id="nwfbb">Fill in</button>';box.hidden=false;
document.getElementById('nwfbb').onclick=()=>{if(confirm('Replace what is written now with the free-book email?'))nwFromBook(L.find(b=>b.id===document.getElementById('nwfbs').value))}}catch(e){console.error(e)}}
