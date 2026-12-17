// ================= Impact map: outreaches from the admin (site/impactMap/places) shown as pins on Nigeria's states =================
(function(){const GEO='/data/nigeria-states-432a34ee.json';let G=null,SEL=null;
const places=()=>npList((S.impactMap||{}).places).filter(p=>p.title).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
async function geo(){if(G)return G;try{const r=await fetch(GEO);G=await r.json()}catch(_){G=null}return G}
const photos=p=>lns(p.photos);
function stats(L){const ppl=L.reduce((s,p)=>s+(+p.people||0),0),st=new Set(L.map(p=>p.state).filter(x=>x&&x!=='other'));
$('#ims').innerHTML=[[npNum(ppl),'People helped'],[npNum(L.length),'Outreaches'],[npNum(st.size),'States reached'],[npNum(L.reduce((s,p)=>s+photos(p).length,0)),'Photos shared']].map(x=>'<div class="np-stat"><b>'+x[0]+'</b><span>'+x[1]+'</span></div>').join('')}
function detail(p){SEL=p&&p.id;const d=$('#imd');document.querySelectorAll('.np-pin').forEach(g=>g.classList.toggle('sel',g.dataset.id===SEL));
if(!p){d.innerHTML='<div class="hint"><h3>Tap a pin</h3><p>Each orange pin is an outreach. Tap one to see the photos and how many people were helped.</p></div>';return}
const ph=photos(p),stName=(G&&G.states.find(s=>s.id===p.state)||{}).name||'';
d.innerHTML=(ph.length?'<div class="ph"><img alt="'+dE(p.title)+'"><span class="cnt">'+npIc('photo')+' '+ph.length+'</span></div>':'')+'<div class="bd">'+(p.people?'<div class="ppl">'+npNum(p.people)+'<small>people helped</small></div>':'')+'<h3>'+dE(p.title)+'</h3><div class="meta">'+(p.date?'<span>'+npIc('cal')+' '+dE(npDate(p.date))+'</span>':'')+'<span>'+npIc('pin')+' '+dE([p.town,stName||(p.state==='other'?p.country:'')].filter(Boolean).join(', '))+'</span></div>'+(p.summary?'<p>'+dE(p.summary)+'</p>':'')+(hrefOf(p.link)?'<a class="btn np-btn-sm" href="'+dE(hrefOf(p.link))+'"'+extA(hrefOf(p.link))+'>Read the story</a>':'')+'</div>';
const im=d.querySelector('.ph img');if(im){resolveSrc(ph[0]).then(u=>{if(u)im.src=u});im.onclick=()=>npLightbox(ph,0)}}
async function render(){if(location.hash!=='#map'||!$('#imm'))return;const M=S.impactMap||{};if(M.title)$('#imh').textContent=M.title;if(M.intro)$('#imi').textContent=M.intro;
const L=places();stats(L);const g=await geo(),box=$('#imm');
if(!g){box.innerHTML='<p class="im-load">The map could not load. Please check your connection.</p>'}else{
const on=new Set(L.map(p=>p.state));
box.innerHTML='<svg viewBox="'+g.viewBox+'" role="img" aria-label="Map of Nigeria"><g class="sts">'+g.states.map(s=>'<path class="im-st'+(on.has(s.id)?' on':'')+'" data-st="'+s.id+'" d="'+s.d+'"><title>'+dE(s.name)+'</title></path>').join('')+'</g><g class="pins"></g></svg>';
const svg=box.querySelector('svg'),pg=svg.querySelector('.pins'),by={};
L.filter(p=>p.state&&p.state!=='other').forEach(p=>{(by[p.state]=by[p.state]||[]).push(p)});
Object.entries(by).forEach(([st,arr])=>{const el=svg.querySelector('[data-st="'+st+'"]');if(!el)return;const b=el.getBBox(),cx=b.x+b.width/2,cy=b.y+b.height/2;
arr.forEach((p,i)=>{const a=i*2.4,rr=arr.length>1?Math.min(b.width,b.height)*0.18+i*2:0,x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr,r=Math.max(6,Math.min(15,5+Math.sqrt(+p.people||1)/3));
const gp=document.createElementNS('http://www.w3.org/2000/svg','g');gp.setAttribute('class','np-pin');gp.dataset.id=p.id;gp.setAttribute('tabindex','0');gp.setAttribute('role','button');gp.setAttribute('aria-label',p.title+(p.people?', '+p.people+' people helped':''));gp.setAttribute('transform','translate('+x.toFixed(1)+' '+y.toFixed(1)+')');
gp.innerHTML='<circle class="pulse" r="'+r+'" style="animation-delay:'+(i*0.4)+'s"></circle><circle class="dot" r="'+r+'"></circle>';gp.onclick=()=>detail(p);gp.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();detail(p)}};pg.append(gp)})})}
detail(L.find(p=>p.id===SEL)||L[0]||null);if(!L.length)$('#imd').innerHTML='<div class="hint"><h3>Our first pins are coming soon.</h3><p>After each outreach we add it here with photos and the number of people helped.</p></div>';
$('#iml').innerHTML=L.length?L.map(p=>{const ph=photos(p);return'<article class="np-card im-card" data-id="'+dE(p.id)+'" tabindex="0"><div class="ph" data-src="'+dE(ph[0]||'')+'"></div><div class="bd">'+(p.people?'<span class="np-tag">'+npIc('people')+' '+npNum(p.people)+' helped</span>':'')+'<h3>'+dE(p.title)+'</h3><div class="meta">'+dE([npDate(p.date),p.town].filter(Boolean).join(' · '))+'</div></div></article>'}).join(''):'<div class="np-empty">No outreaches on the map yet.</div>';
$('#iml').querySelectorAll('.ph[data-src]').forEach(el=>{const v=el.dataset.src;if(v){const i=mImg(v,'');el.append(i)}});
$('#iml').querySelectorAll('.im-card').forEach(c=>{const go=()=>{const p=L.find(x=>x.id===c.dataset.id);detail(p);$('#imm').scrollIntoView({behavior:'smooth',block:'center'})};c.onclick=go;c.onkeydown=e=>{if(e.key==='Enter')go()}})}
(window.ubNewPages=window.ubNewPages||[]).push(render);addEventListener('hashchange',()=>setTimeout(render,30));if(location.hash==='#map')setTimeout(render,600)})();
