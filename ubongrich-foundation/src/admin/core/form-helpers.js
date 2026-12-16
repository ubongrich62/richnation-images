// ================= shared form helpers =================
const clean2=o=>{const r={};Object.entries(o).forEach(([k,v])=>{if(v===null||v===undefined||v===''||(typeof v==='number'&&isNaN(v)))return;r[k]=v});return r};
function fieldsHtml(sp,v){v=v||{};return sp.map(s=>{if(s.t==='title')return'<h3 class="full">'+esc(s.l)+'</h3>';const val=v[s.k]!==undefined?v[s.k]:(s.def!==undefined?s.def:''),id='f_'+s.k,hint=s.h?'<small>'+esc(s.h)+'</small>':'';let c;
if(s.t==='check')return'<div class="'+(s.w?'full':'')+'"><label class="chk"><input type="checkbox" id="'+id+'"'+(val?' checked':'')+'> '+esc(s.l)+'</label>'+hint+'</div>';
if(s.t==='select')c='<select id="'+id+'">'+s.o.map(o=>'<option value="'+esc(o[0])+'"'+(String(val)===String(o[0])?' selected':'')+'>'+esc(o[1])+'</option>').join('')+'</select>';
else if(s.t==='textarea'||s.t==='mlist')c='<textarea id="'+id+'" rows="'+(s.rows||4)+'">'+esc(val)+'</textarea>'+(s.t==='mlist'?'<input type="file" accept="image/*" data-add="'+id+'">':'');
else if(s.t==='range')c='<input type="range" id="'+id+'" min="'+s.min+'" max="'+s.max+'" step="'+(s.step||1)+'" value="'+esc(val===''?s.def:val)+'"><small class="rv_'+s.k+'">'+esc(val===''?s.def:val)+'</small>';
else if(s.t==='media')c='<input id="'+id+'" value="'+esc(val)+'" placeholder="Picture link, or upload below"><input type="file" accept="image/*" data-for="'+id+'">';
else c='<input id="'+id+'" type="'+(s.t||'text')+'" value="'+esc(val)+'"'+(s.min!=null?' min="'+s.min+'"':'')+(s.max!=null?' max="'+s.max+'"':'')+(s.step?' step="'+s.step+'"':'')+'>';
return'<div class="'+(s.w?'full':'')+'"><label for="'+id+'">'+esc(s.l)+'</label>'+c+hint+'</div>'}).join('')}
function readF(sp,root){const o={};sp.forEach(s=>{if(s.t==='title')return;const e=root.querySelector('#f_'+s.k);if(!e)return;o[s.k]=s.t==='check'?e.checked:(s.t==='number'||s.t==='range')?(e.value===''?null:Number(e.value)):e.value.trim()});return o}
function setF(sp,root,v){sp.forEach(s=>{if(s.t==='title'||v[s.k]===undefined)return;const e=root.querySelector('#f_'+s.k);if(!e)return;if(s.t==='check')e.checked=!!v[s.k];else{e.value=v[s.k];const o=root.querySelector('.rv_'+s.k);if(o)o.textContent=v[s.k]}})}
function wireF(root,onChange){root.querySelectorAll('input[type=range]').forEach(r=>r.addEventListener('input',()=>{const o=root.querySelector('.rv_'+r.id.slice(2));if(o)o.textContent=r.value}));
root.querySelectorAll('input[type=file][data-for]').forEach(f=>f.onchange=async()=>{const t=root.querySelector('#'+f.dataset.for);if(!f.files[0])return;try{t.value='media:'+await upload(f.files[0],/_logo$/.test(t.id));toast('Picture uploaded.');t.dispatchEvent(new Event('input',{bubbles:true}))}catch(e){toast(e.message)}});
root.querySelectorAll('input[type=file][data-add]').forEach(f=>f.onchange=async()=>{const t=root.querySelector('#'+f.dataset.add);if(!f.files[0])return;try{t.value=(t.value.trim()?t.value.trim()+'\n':'')+'media:'+await upload(f.files[0]);toast('Picture added to the list.')}catch(e){toast(e.message)}f.value=''});
if(onChange)root.addEventListener('input',onChange)}
const YN=(a,b)=>[[a,a],[b,b]];
