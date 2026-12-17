// ---------- hard copy delivery tracking (the buyer follows it on the website at #track/UR-XXXX-XXXX)
const TRKL={confirmed:'Order confirmed',preparing:'Packing the book',shipped:'Handed to delivery',in_transit:'On the way',out_for_delivery:'Out for delivery',delivered:'Delivered',delayed:'Delivery delayed',cancelled:'Order cancelled'};
const TRKS=['confirmed','preparing','shipped','in_transit','out_for_delivery','delivered'];
const tAt=x=>{try{const d=x&&x.toDate?x.toDate():x&&x.seconds?new Date(x.seconds*1e3):new Date(x);return isNaN(d)?'':d.toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}catch(_){return''}};
let BKTAB='orders';
const dkAgo=x=>{const d=x&&x.toDate?x.toDate():x&&x.seconds?new Date(x.seconds*1e3):new Date(x);const s=(Date.now()-d)/1e3;if(isNaN(s))return'';if(s<60)return'just now';if(s<3600)return Math.floor(s/60)+' min ago';if(s<86400)return Math.floor(s/3600)+' h ago';if(s<172800)return'yesterday';return tAt(d)};
const DKQ=['Your book is packed and ready to go','The dispatch rider has picked up your book','The dispatch rider is on the way to you','The rider is close by. Please keep your phone on','The rider will call you shortly','Your book has arrived in your city','Slight delay because of traffic. It will reach you soon','We tried to deliver but could not reach you. Please call us'];
const DKV={bike:'Motorbike',car:'Car',van:'Van',bus:'Bus',walk:'On foot'};
const DKI={confirmed:'&#10003;',preparing:'&#9634;',shipped:'&#8599;',in_transit:'&#10148;',out_for_delivery:'&#9873;',delivered:'&#9733;'};
// The delivery console: one place to move an order along, say where the book is, set the rider and message the buyer.
function trkAdminBox(r){const t=r.tracking||{},no=r.trackingNo,cur=t.stage||'confirmed',i=Math.max(0,TRKS.indexOf(cur)),fin=cur==='delivered',link=no?location.origin+'/#track/'+no:'',a=r.address||{},nx=fin?'':TRKS[i+1]||'',rd=t.rider||{},ev=t.events||[],ph=s=>String(s||'').replace(/\D/g,'').replace(/^0/,'234');
return '<div class="trka dk"><div class="dkhd"><h3>'+aIc('radar')+' Delivery console</h3>'+(no?'<span class="dkno">'+esc(no)+'</span>':'')+'</div>'+(no?'<div class="row dkln"><button type="button" class="btn g sm" id="tkcl">Copy tracking link</button>'+(r.phone?'<a class="btn g sm" target="_blank" rel="noopener" href="https://wa.me/'+esc(ph(r.phone))+'?text='+encodeURIComponent('Hello '+String(r.fullName||'').split(' ')[0]+', you can follow your book "'+r.title+'" live here: '+link+' (tracking number '+no+'). UbongRich Foundation')+'">Send link on WhatsApp</a><a class="btn g sm" href="tel:'+esc(r.phone)+'">Call buyer</a>':'')+'<a class="btn g sm" target="_blank" rel="noopener" href="'+esc(link)+'">See what the buyer sees</a></div>':'<p class="mute" style="margin:0 0 10px">This order has no tracking number yet. Sending an update creates one.</p>')+
'<p class="mute dkhint">Tap the step the order is at now. Green steps are done.</p><div class="dkst" id="dkst">'+TRKS.map((k,n)=>'<button type="button" data-st="'+k+'" class="'+(n<i||fin?'done':n===i?'now':'')+(k===nx?' pick':'')+'" aria-pressed="'+(k===nx)+'"><i>'+(n<i||fin?'&#10003;':DKI[k])+'</i><span>'+esc(TRKL[k])+'</span></button>').join('')+'<button type="button" data-st="delayed" class="dly'+(t.delayed?' now':'')+'" aria-pressed="false"><i>!</i><span>Delayed</span></button></div>'+
'<form id="btf" novalidate><input type="hidden" id="tks" value="'+nx+'"><p id="dkpick" class="dkpick"></p>'+
'<div class="dkbox"><label for="tkp"><b>'+aIc('pin')+' Where is the book now?</b> <small class="mute">(the buyer sees this on the map line)</small></label><input id="tkp" maxlength="120" placeholder="For example Itam junction, Uyo"><div class="dkchips" data-to="tkp">'+['Our office, Uyo','Left Uyo','On the road to '+(a.city||'your city'),'Arrived in '+(a.city||'your city'),'Near '+String(a.line||'your street').split(',')[0].slice(0,40),'At the delivery hub'].map(x=>'<button type="button">'+esc(x)+'</button>').join('')+'</div>'+
'<label for="tkn" style="margin-top:10px"><b>'+aIc('chat')+' Message for the buyer</b></label><textarea id="tkn" rows="2" maxlength="400" placeholder="Type a message, or tap one below"></textarea><div class="dkchips" data-to="tkn">'+DKQ.map(x=>'<button type="button">'+esc(x)+'</button>').join('')+'</div></div>'+
'<div class="dkbox"><b>'+aIc('bike')+' Dispatch rider</b> <small class="mute">(name and phone show on the buyer\'s tracking page)</small><div class="g2"><label>Name<input id="tkrn" maxlength="80" value="'+esc(rd.name||'')+'" placeholder="For example Emeka"></label><label>Phone<input id="tkrp" maxlength="30" value="'+esc(rd.phone||'')+'" placeholder="+234..."></label><label>Vehicle<select id="tkv">'+Object.entries(DKV).map(([k,v])=>'<option value="'+k+'"'+((rd.vehicle||'bike')===k?' selected':'')+'>'+v+'</option>').join('')+'</select></label><label>Plate number (optional)<input id="tkpl" maxlength="20" value="'+esc(rd.plate||'')+'"></label></div><div class="row" style="margin-top:6px"><button type="button" class="btn g sm" id="tkrs">Save rider only</button>'+(rd.phone?'<a class="btn g sm" href="tel:'+esc(rd.phone)+'">Call rider</a><a class="btn g sm" target="_blank" rel="noopener" href="https://wa.me/'+esc(ph(rd.phone))+'?text='+encodeURIComponent('Hello '+rd.name+', please deliver order '+(no||r.orderId)+' to '+r.fullName+', '+[a.line,a.city,a.state].filter(Boolean).join(', ')+'. Phone '+(r.phone||'')+'.')+'">Send rider the address</a>':'')+'</div></div>'+
'<div class="dkbox"><div class="g2"><label>'+aIc('cal')+' Expected delivery date<input id="tke" type="date" value="'+esc(t.eta||'')+'"></label><label>'+aIc('clock')+' Delivery time window<input id="tkwin" maxlength="40" value="'+esc(t.etaWindow||'')+'" placeholder="For example 2pm - 5pm"></label></div><details'+(t.courier?' open':'')+'><summary>Courier company and waybill (optional)</summary><div class="g2"><label>Courier company<input id="tkc" maxlength="80" value="'+esc(t.courier||'')+'" placeholder="For example GIG Logistics"></label><label>Waybill or courier tracking number<input id="tkw" maxlength="80" value="'+esc(t.waybill||'')+'"></label></div></details></div>'+
'<label class="chk"><input type="checkbox" id="tkm" checked> Email the buyer about this update</label><p id="tkmsg" role="alert"></p><div class="row"><button class="btn" type="submit" id="tkgo">Send update</button>'+(ev.length>1?'<button type="button" class="btn g" id="tku">Undo last update</button>':'')+'</div></form>'+
(ev.length?'<h3 class="dkh">Journey so far</h3><ol class="dktl">'+ev.slice().reverse().map(e=>'<li class="'+(e.stage==='delayed'?'late':'')+'"><b>'+esc(e.kind==='update'?'Update':TRKL[e.stage]||e.stage)+'</b>'+(e.place?' <span class="dkpl">'+aIc('pin')+' '+esc(e.place)+'</span>':'')+(e.note?'<br>'+esc(e.note):'')+'<br><small class="mute">'+esc(tAt(e.at))+' · '+esc(dkAgo(e.at))+(e.by?' · '+esc(e.by):'')+'</small></li>').join('')+'</ol>':'')+'</div>'}
function trkAdminWire(r,mm){const f=$('#btf');if(!f)return;const cur=(r.tracking&&r.tracking.stage)||'confirmed',cl=$('#tkcl');if(cl)cl.onclick=()=>navigator.clipboard.writeText(location.origin+'/#track/'+r.trackingNo).then(()=>toast('Tracking link copied.'),()=>toast('Could not copy.'));
const pick=()=>{const v=$('#tks').value;mm.querySelectorAll('#dkst button').forEach(b=>{const on=b.dataset.st===v;b.classList.toggle('pick',on);b.setAttribute('aria-pressed',on)});$('#dkpick').innerHTML=v?'This update moves the order to <b>'+esc(TRKL[v])+'</b>.':'This update keeps the step at <b>'+esc(TRKL[cur])+'</b> and adds the place or message below.';$('#tkgo').textContent=v==='delivered'?'Mark as delivered':v?'Move to '+TRKL[v]:'Send update'};
mm.querySelectorAll('#dkst button').forEach(b=>b.onclick=()=>{const v=b.dataset.st;$('#tks').value=$('#tks').value===v||(v===cur&&v!=='delayed')?'':v;pick()});pick();
mm.querySelectorAll('.dkchips').forEach(c=>c.querySelectorAll('button').forEach(b=>b.onclick=()=>{const el=$('#'+c.dataset.to);el.value=b.textContent;el.focus()}));
const done=(j,msg)=>{r.tracking=j.tracking;r.trackingNo=j.trackingNo;if(j.status)r.status=j.status;toast(msg);const box=mm.querySelector('.dk');box.insertAdjacentHTML('afterend',trkAdminBox(r));box.remove();trkAdminWire(r,mm);mm.querySelector('.dk').classList.add('dkflash');DKDIRTY=true};
const rider=()=>({riderName:$('#tkrn').value.trim(),riderPhone:$('#tkrp').value.trim(),vehicle:$('#tkv').value,plate:$('#tkpl').value.trim()});
$('#tkrs').onclick=async e=>{const b=e.target;b.disabled=true;$('#tkmsg').textContent='';try{const j=await api('/books/track',{id:r._id,...rider(),notify:false});done(j,'Rider saved. The buyer can see the rider now.')}catch(err){$('#tkmsg').textContent=err.message;b.disabled=false}};
const u=$('#tku');if(u)u.onclick=async()=>{if(!confirm('Remove the last update from the buyer\'s tracking page?'))return;u.disabled=true;try{const j=await api('/books/track',{id:r._id,action:'undo'});done(j,'Last update removed.')}catch(err){$('#tkmsg').textContent=err.message;u.disabled=false}};
f.onsubmit=async e=>{e.preventDefault();const st=$('#tks').value,note=$('#tkn').value.trim(),place=$('#tkp').value.trim();if(st==='delivered'&&!confirm('Mark this book as delivered to '+r.fullName+'?'))return;const b=$('#tkgo');b.disabled=true;$('#tkmsg').textContent='';
const body={id:r._id,note,place,eta:$('#tke').value,etaWindow:$('#tkwin').value.trim(),...rider(),courier:$('#tkc').value.trim(),waybill:$('#tkw').value.trim(),notify:$('#tkm').checked};if(st)body.stage=st;
try{const j=await api('/books/track',body);done(j,(st?'Moved to '+TRKL[st]:place||note?'Update sent':'Saved')+(j.email==='sent'?'. The buyer was emailed.':'.'))}catch(err){$('#tkmsg').textContent=err.message;b.disabled=false}}}
let DKDIRTY=false;
function trkDesk(r){if(!r)return;DKDIRTY=false;const a=r.address||{};const mm=modal('<div class="row" style="justify-content:space-between;align-items:flex-start"><div><h2 style="margin:0">'+esc(r.fullName)+'</h2><p class="mute" style="margin:4px 0 0">'+esc(r.title)+' x'+esc(r.quantity||1)+' · '+esc(r.pay==='delivery'?'Pay on delivery: '+fm(r.currency,r.amountMinor/100):'Paid')+' · ordered '+esc(dt(r.createdAt))+'</p></div><button type="button" class="btn g sm" id="dkx">Close</button></div><div class="dkaddr"><b>Deliver to:</b> '+esc([a.line,a.city,a.state,a.country].filter(Boolean).join(', '))+(a.notes?' <i>('+esc(a.notes)+')</i>':'')+'<br><b>Phone:</b> '+esc(r.phone||'')+' · <b>Email:</b> '+esc(r.email||'')+(r.shipZone?'<br><b>Delivery zone:</b> '+esc(r.shipZone)+(r.deliveryMinor?' ('+esc(fm(r.currency,r.deliveryMinor/100))+')':''):'')+'</div>'+trkAdminBox(r));mm.classList.add('dkm');
const close=()=>{mm.remove();if(DKDIRTY)vBooks(BKTAB)};$('#dkx').onclick=close;mm.addEventListener('click',e=>{if(e.target===mm&&DKDIRTY)vBooks(BKTAB)});trkAdminWire(r,mm)}
// Delivery fees and days for each place (site/books/shipping). The website and the server use the same rules.
// Until the admin saves, the suggested fees from Uyo (SHIP_DEF) are used everywhere.
const SHIP_DEF=/*SHIPDEF*/{rate:1400,zones:[
{country:'Nigeria',state:'Uyo',fee:2000,minDays:1,maxDays:2},
{country:'Nigeria',state:'Akwa Ibom',fee:2500,minDays:1,maxDays:3},
{country:'Nigeria',state:'Cross River',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Rivers',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Abia',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Bayelsa',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Imo',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Ebonyi',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Enugu',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Anambra',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Delta',fee:4500,minDays:2,maxDays:4},
{country:'Nigeria',state:'Edo',fee:4500,minDays:2,maxDays:4},
{country:'Nigeria',state:'Lagos',fee:5000,minDays:2,maxDays:3},
{country:'Nigeria',state:'Ogun',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Oyo',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Osun',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Ondo',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Ekiti',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'FCT, Abuja, Federal Capital Territory',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Benue',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kogi',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kwara',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Nasarawa',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Niger',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Plateau',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kaduna',fee:6000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kano',fee:6000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Adamawa',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Bauchi',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Gombe',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Taraba',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Jigawa',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Katsina',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Kebbi',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Sokoto',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Zamfara',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Borno',fee:7000,minDays:4,maxDays:7},
{country:'Nigeria',state:'Yobe',fee:7000,minDays:4,maxDays:7},
{country:'Nigeria',state:'',fee:5500,minDays:3,maxDays:6},
{country:'Ghana',usd:35,minDays:5,maxDays:10},
{country:'Benin',usd:35,minDays:5,maxDays:10},
{country:'Togo',usd:35,minDays:5,maxDays:10},
{country:'Cameroon',usd:35,minDays:5,maxDays:10},
{country:'Côte d’Ivoire',usd:38,minDays:5,maxDays:10},
{country:'Senegal',usd:40,minDays:6,maxDays:12},
{country:'Sierra Leone',usd:40,minDays:6,maxDays:12},
{country:'Liberia',usd:40,minDays:6,maxDays:12},
{country:'Gambia',usd:40,minDays:6,maxDays:12},
{country:'South Africa',usd:45,minDays:6,maxDays:12},
{country:'Kenya',usd:45,minDays:6,maxDays:12},
{country:'Rwanda',usd:45,minDays:6,maxDays:12},
{country:'Uganda',usd:45,minDays:6,maxDays:12},
{country:'Tanzania',usd:45,minDays:6,maxDays:12},
{country:'Egypt',usd:45,minDays:6,maxDays:12},
{country:'United Kingdom',usd:45,minDays:5,maxDays:10},
{country:'Ireland',usd:50,minDays:6,maxDays:12},
{country:'Germany',usd:55,minDays:6,maxDays:12},
{country:'France',usd:55,minDays:6,maxDays:12},
{country:'Netherlands',usd:55,minDays:6,maxDays:12},
{country:'Belgium',usd:55,minDays:6,maxDays:12},
{country:'Italy',usd:55,minDays:6,maxDays:12},
{country:'Spain',usd:55,minDays:6,maxDays:12},
{country:'Sweden',usd:60,minDays:6,maxDays:12},
{country:'Norway',usd:60,minDays:6,maxDays:12},
{country:'United States',usd:60,minDays:6,maxDays:12},
{country:'Canada',usd:60,minDays:6,maxDays:12},
{country:'United Arab Emirates',usd:50,minDays:5,maxDays:10},
{country:'Saudi Arabia',usd:50,minDays:5,maxDays:10},
{country:'Qatar',usd:50,minDays:5,maxDays:10},
{country:'China',usd:65,minDays:7,maxDays:14},
{country:'India',usd:65,minDays:7,maxDays:14},
{country:'Australia',usd:70,minDays:8,maxDays:15},
{country:'New Zealand',usd:75,minDays:8,maxDays:15},
{country:'Brazil',usd:75,minDays:8,maxDays:16}],
other:{on:true,usd:80,minDays:10,maxDays:21}}/*SHIPDEF*/;
function shipEditor(m,saved){const has=saved&&(saved.zones||saved.other),sh=JSON.parse(JSON.stringify(has?saved:SHIP_DEF));let zones=(Array.isArray(sh.zones)?sh.zones:Object.values(sh.zones||{})).filter(Boolean);const ot=sh.other||{on:true,minDays:7,maxDays:21};
const c=document.createElement('div');c.className='card';c.style.marginTop='18px';
const v=x=>x===undefined||x===null?'':x;
const row=z=>'<tr><td><input data-f="country" maxlength="60" value="'+esc(v(z.country))+'" placeholder="Nigeria" aria-label="Country"></td><td><input data-f="state" maxlength="200" value="'+esc(v(z.state))+'" placeholder="Empty = whole country" aria-label="State or cities"></td><td><input data-f="fee" type="number" min="0" step="any" value="'+esc(v(z.fee))+'" aria-label="Fee in Naira"></td><td><input data-f="usd" type="number" min="0" step="any" value="'+esc(v(z.usd))+'" aria-label="Fee in dollars"></td><td><input data-f="minDays" type="number" min="0" max="120" value="'+esc(v(z.minDays))+'" aria-label="Days from"></td><td><input data-f="maxDays" type="number" min="0" max="120" value="'+esc(v(z.maxDays))+'" aria-label="Days to"></td><td><button type="button" class="btn d sm" data-rm aria-label="Remove this place">&times;</button></td></tr>';
c.innerHTML='<h2>Delivery fees and days</h2>'+(has?'':'<p class="shnote">'+aIc('ok')+' The suggested fees below are <b>already working on the website</b> (sent from Uyo; Nigerian fees are typical courier prices for one book, fees abroad are typical courier prices in dollars). Change anything you like and press <b>Save delivery fees</b>.</p>')+'<p class="mute">Buyers see the fee and the expected days on the order form as soon as they type their address, and the fee is added to their total. The most exact row wins: a row with a state or city first, then a row for the whole country (state left empty), then <b>all other countries</b>. List several states or cities in one row with commas. Put a fee in <b>&#8358;</b>, or in <b>$</b> and it is turned into Naira with the dollar rate below (rounded to the nearest &#8358;100). Leave both empty to use the delivery fee set on each book.</p>'+
'<div class="dkbox shrate"><label for="shr"><b>Dollar rate</b> (&#8358; for $1)</label><div class="row" style="align-items:center"><input id="shr" type="number" min="1" step="any" value="'+esc(v(sh.rate||SHIP_DEF.rate))+'" style="max-width:160px;margin:0"><button type="button" class="btn g sm" id="shrt">Use today\'s rate</button><small class="mute" id="shrm"></small></div><small class="mute">All dollar fees change together when you change the rate. Remember to press Save.</small></div>'+
'<div class="row" style="align-items:center;margin:8px 0"><input id="shq" placeholder="Find a country, state or city" style="max-width:280px;margin:0"><small class="mute" id="shc"></small></div><div class="shipw"><table class="shipt"><thead><tr><th>Country</th><th>State or cities</th><th>Fee (&#8358;)</th><th>or fee ($)</th><th>Days from</th><th>Days to</th><th></th></tr></thead><tbody id="shb">'+zones.map(row).join('')+'</tbody></table></div><div class="row"><button type="button" class="btn g sm" id="sha">+ Add a place in Nigeria</button><button type="button" class="btn g sm" id="shn">+ Add a country</button><button type="button" class="btn g sm" id="shd">Reset to the suggested fees</button></div><div class="dkbox"><label class="chk"><input type="checkbox" id="sho"'+(ot.on!==false?' checked':'')+'> Deliver to all other countries</label><div class="g2" id="shog"><label>Fee (&#8358;) or fee ($)<span style="display:flex;gap:6px"><input id="shof" type="number" min="0" step="any" value="'+esc(v(ot.fee))+'" placeholder="&#8358;"><input id="shou" type="number" min="0" step="any" value="'+esc(v(ot.usd))+'" placeholder="$"></span></label><label>Days from / to<span style="display:flex;gap:6px"><input id="shon" type="number" min="0" max="120" value="'+esc(v(ot.minDays??7))+'"><input id="shox" type="number" min="0" max="120" value="'+esc(v(ot.maxDays??21))+'"></span></label></div><small class="mute">When this is off, people in other countries are told you do not deliver there yet.</small></div><p id="shm" role="alert"></p><div class="row"><button type="button" class="btn" id="shs">Save delivery fees</button></div>';
m.append(c);const $c=s=>c.querySelector(s),tb=$c('#shb');
const hint=()=>{const r=+$c('#shr').value||SHIP_DEF.rate;tb.querySelectorAll('tr').forEach(tr=>{const u=tr.querySelector('[data-f=usd]').value,f=tr.querySelector('[data-f=fee]');f.placeholder=u!==''?'= '+(Math.round(+u*r/100)*100).toLocaleString('en-NG'):'';f.disabled=u!==''});const u=$c('#shou').value;$c('#shof').placeholder=u!==''?'= '+(Math.round(+u*r/100)*100).toLocaleString('en-NG'):'₦';$c('#shof').disabled=u!==''};
const wr=()=>{tb.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{b.closest('tr').remove();cnt()});hint()};
const cnt=()=>{const q=$c('#shq').value.toLowerCase().trim();let n=0;tb.querySelectorAll('tr').forEach(tr=>{const t=[...tr.querySelectorAll('input')].map(i=>i.value).join(' ').toLowerCase(),show=!q||t.includes(q);tr.hidden=!show;if(show)n++});$c('#shc').textContent=n+' place'+(n===1?'':'s')+(q?' found':'')};
wr();cnt();c.addEventListener('input',e=>{if(e.target.id==='shq')cnt();else hint()});
$c('#sha').onclick=()=>{$c('#shq').value='';cnt();tb.insertAdjacentHTML('afterbegin',row({country:'Nigeria',minDays:3,maxDays:5}));wr();cnt();tb.firstElementChild.querySelector('[data-f=state]').focus()};
$c('#shn').onclick=()=>{$c('#shq').value='';cnt();tb.insertAdjacentHTML('beforeend',row({minDays:7,maxDays:14}));wr();cnt();tb.lastElementChild.querySelector('input').focus()};
$c('#shd').onclick=()=>{if(!confirm('Put back all the suggested fees? Your changes in this table are replaced (nothing is saved until you press Save).'))return;tb.innerHTML=SHIP_DEF.zones.map(row).join('');$c('#shr').value=SHIP_DEF.rate;$c('#sho').checked=true;$c('#shof').value='';$c('#shou').value=SHIP_DEF.other.usd;$c('#shon').value=SHIP_DEF.other.minDays;$c('#shox').value=SHIP_DEF.other.maxDays;wr();cnt();tog()};
$c('#shrt').onclick=async e=>{const b=e.target,msg=$c('#shrm');b.disabled=true;msg.textContent='Checking...';try{const r=await sfetch('/api/donation-settings',{cache:'no-store'}),j=await r.json(),R=j&&j.rates;if(!R||!R.NGN)throw new Error('no rate');const ngn=R.NGN/(R.USD||1);$c('#shr').value=Math.round(ngn*100)/100;msg.textContent='Today: ₦'+ngn.toLocaleString('en-NG',{maximumFractionDigits:2})+' for $1'+(j.ratesAt?' ('+String(j.ratesAt).slice(0,16)+')':'')+'. Press Save to use it.';hint()}catch(_){msg.textContent='Could not get today\'s rate. '+(window.netWhy?netWhy():'')+' You can type it yourself.'}b.disabled=false};
const tog=()=>{$c('#shog').style.opacity=$c('#sho').checked?1:.4};$c('#sho').onchange=tog;tog();
$c('#shs').onclick=async e=>{const msg=$c('#shm');msg.textContent='';const n=x=>x===''?'':Number(x);const out=[];let bad='';const rate=n($c('#shr').value);if(!(rate>0))bad='Type the dollar rate (how many Naira for $1).';
tb.querySelectorAll('tr').forEach((tr,i)=>{const g=k=>tr.querySelector('[data-f='+k+']').value.trim();if(!g('country')&&!g('state')&&g('fee')===''&&g('usd')==='')return;if(!g('country'))bad=bad||'Row '+(i+1)+': type the country.';const lo=n(g('minDays')),hi=n(g('maxDays'));if(lo===''||hi===''||lo>hi)bad=bad||'Row '+(i+1)+' ('+(g('state')||g('country'))+'): the days must be filled in, and "Days to" cannot be less than "Days from".';const z={country:g('country'),state:g('state'),minDays:lo,maxDays:hi};if(g('usd')!=='')z.usd=n(g('usd'));else z.fee=n(g('fee'));out.push(z)});
const on=$c('#sho').checked,olo=n($c('#shon').value),ohi=n($c('#shox').value);if(on&&(olo===''||ohi===''||olo>ohi))bad=bad||'Other countries: fill in the days, and "to" cannot be less than "from".';if(bad){msg.textContent=bad;return}
const oth=on?{on:true,minDays:olo,maxDays:ohi}:{on:false};if(on){if($c('#shou').value!=='')oth.usd=n($c('#shou').value);else oth.fee=n($c('#shof').value)}
e.target.disabled=true;try{await set(ref(rt,'site/books/shipping'),{rate,zones:out,other:oth,updatedAt:Date.now()});bumpPub();toast('Delivery fees saved. Buyers see them now.');const nt=c.querySelector('.shnote');if(nt)nt.remove()}catch(err){msg.textContent='Failed: '+err.message}e.target.disabled=false}}

