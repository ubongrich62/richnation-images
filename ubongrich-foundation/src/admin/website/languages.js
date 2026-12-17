// ---------- Languages (Realtime Database site/i18n/<pcm|ibb>): the team writes the Pidgin and Ibibio wording for each English line
const I18N_L=[['pcm','Pidgin'],['ibb','Ibibio']];
const i18nKey=t=>{let h=0x811c9dc5;for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}return'k'+h.toString(16)+t.length.toString(36)};
const i18nNorm=t=>String(t||'').replace(/\s+/g,' ').trim();
const I18N_SEED='/data/i18n-pcm-d01daba7.json';
async function vLanguages(){let UBS={};try{const r=await fetch(I18N_SEED);if(r.ok)UBS=await r.json()}catch(_){}const all=(await get(ref(rt,'site/i18n'))).val()||{},m=$('#main');let L='pcm',rows=[],shown=150;
m.innerHTML='<div class="card"><h2>Languages</h2><p>Visitors can read the website in English, Pidgin or Ibibio using the globe button at the top. For each English line, write how it should read. Lines left empty stay in English.</p>'+
'<p class="mute">Ibibio stays hidden from visitors until you switch it on below. Please ask a fluent Ibibio speaker to write or check the wording before you switch it on. The Pidgin starter wording was prepared for you; please read it through and correct anything that does not sound right.</p>'+
'<div class="row" role="tablist">'+I18N_L.map(x=>'<button type="button" class="btn g sm" role="tab" data-lt="'+x[0]+'">'+x[1]+'</button>').join('')+'</div>'+
'<label class="chk" style="margin-top:12px"><input type="checkbox" id="i18on"> <span id="i18onl"></span></label>'+
'<div class="row" style="margin-top:10px"><input id="i18q" placeholder="Search the English or the translation" style="flex:1;min-width:200px"><label class="chk"><input type="checkbox" id="i18e"> Only lines without a translation</label></div>'+
'<p class="mute" id="i18c"></p><div id="i18r"></div><p id="i18m" role="alert"></p><div class="row"><button type="button" class="btn" id="i18s">Save and publish</button></div></div>'+
'<div class="card"><h2>Add more lines from the website</h2><p>1. Press <b>Open the website to collect text</b>. 2. In that tab, visit every page you want translated (open menus, forms and pop-ups too). 3. Come back here and press <b>Add the text I collected</b>.</p><div class="row"><a class="btn g" href="/?i18n=collect#home" target="_blank" rel="noopener">Open the website to collect text</a><button type="button" class="btn g" id="i18a">Add the text I collected</button></div></div>';
const seed=()=>L==='pcm'?UBS:{};
const build=()=>{const st=((all[L]||{}).strings)||{},sd=seed(),map=new Map();Object.keys(sd).forEach(en=>map.set(en,{en,tr:sd[en],seed:sd[en]}));
Object.values(st).forEach(x=>{const en=i18nNorm(x&&x.en);if(!en)return;const r=map.get(en)||{en,tr:'',seed:''};r.tr=x.off?'':i18nNorm(x.tr);map.set(en,r)});
(all._extra||[]).forEach(en=>{if(!map.has(en))map.set(en,{en,tr:'',seed:''})});rows=[...map.values()]};
const read=()=>{$('#i18r').querySelectorAll('textarea[data-i]').forEach(t=>{rows[+t.dataset.i].tr=i18nNorm(t.value)})};
const draw=()=>{const q=$('#i18q').value.trim().toLowerCase(),e=$('#i18e').checked;const F=rows.map((r,i)=>[r,i]).filter(([r])=>(!e||!r.tr)&&(!q||r.en.toLowerCase().includes(q)||r.tr.toLowerCase().includes(q)));
$('#i18c').textContent=rows.filter(r=>r.tr).length+' of '+rows.length+' lines translated'+(F.length!==rows.length?' · showing '+Math.min(F.length,shown)+' of '+F.length:'');
$('#i18r').innerHTML=F.length?'<div class="scroll"><table><thead><tr><th style="width:45%">English</th><th>'+esc(I18N_L.find(x=>x[0]===L)[1])+'</th></tr></thead><tbody>'+F.slice(0,shown).map(([r,i])=>'<tr><td>'+esc(r.en)+'</td><td><textarea data-i="'+i+'" rows="'+(r.en.length>90?3:1)+'" style="width:100%" aria-label="Translation">'+esc(r.tr)+'</textarea></td></tr>').join('')+'</tbody></table></div>'+(F.length>shown?'<p><button type="button" class="btn g sm" id="i18more">Show more</button></p>':''):'<p class="mute">No lines match.</p>';
const mo=$('#i18more');if(mo)mo.onclick=()=>{read();shown+=150;draw()}};
const tab=l=>{if(rows.length)read();L=l;shown=150;build();m.querySelectorAll('[data-lt]').forEach(b=>{b.setAttribute('aria-selected',String(b.dataset.lt===L));b.classList.toggle('g',b.dataset.lt!==L)});
const c=all[L]||{};$('#i18on').checked=L==='pcm'?c.enabled!==false:c.enabled===true;$('#i18onl').textContent='Offer '+I18N_L.find(x=>x[0]===L)[1]+' to visitors';draw()};
m.querySelectorAll('[data-lt]').forEach(b=>b.onclick=()=>{saveLocal();tab(b.dataset.lt)});
let qt=0;$('#i18q').oninput=()=>{read();clearTimeout(qt);qt=setTimeout(()=>{shown=150;draw()},250)};$('#i18e').onchange=()=>{read();draw()};
const pack=()=>{read();const sd=seed(),strings={};rows.forEach(r=>{if(r.tr&&r.tr!==r.seed)strings[i18nKey(r.en)]={en:r.en,tr:r.tr};else if(!r.tr&&r.seed)strings[i18nKey(r.en)]={en:r.en,off:true};else if(!r.tr&&!r.seed)strings[i18nKey(r.en)]={en:r.en}});return{enabled:$('#i18on').checked,strings}};
const saveLocal=()=>{if(!rows.length)return;all[L]=pack()};
$('#i18a').onclick=()=>{let s=[];try{s=JSON.parse(localStorage.getItem('ub_i18n_seen')||'[]')}catch(_){}s=s.map(i18nNorm).filter(t=>t&&/[A-Za-z]{2}/.test(t)&&t.length<=300);if(!s.length){toast('Nothing collected yet. Open the website with the button first.');return}
read();const have=new Set(rows.map(r=>r.en));let n=0;s.forEach(en=>{if(!have.has(en)){rows.push({en,tr:'',seed:''});have.add(en);n++}});all._extra=[...new Set([...(all._extra||[]),...s])];$('#i18e').checked=true;draw();toast(n+' new line(s) added. Write the translations, then Save and publish.')};
$('#i18s').onclick=async()=>{const b=$('#i18s');b.disabled=true;try{saveLocal();const out={};I18N_L.forEach(([k])=>{if(all[k])out[k]=all[k]});
const sz=JSON.stringify(out).length;if(sz>400000)throw new Error('There is too much text to save at once. Please remove some lines.');
await set(ref(rt,'site/i18n'),out);bumpPub();$('#i18m').textContent='';toast('Published. Visitors see the new wording within a minute.')}catch(err){$('#i18m').textContent='Failed: '+err.message}b.disabled=false};
tab('pcm')}
