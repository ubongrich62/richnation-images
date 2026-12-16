/* Branded currency picker: keeps the real <select> (hidden) as the value the forms read. */
(function(){
var POP=['NGN','USD','GBP','EUR','CAD','GHS','KES','ZAR','AUD','AED'];
function sym(c){try{var p=new Intl.NumberFormat('en',{style:'currency',currency:c,currencyDisplay:'narrowSymbol'}).formatToParts(0).find(function(x){return x.type==='currency'});return p&&p.value!==c?p.value:c.slice(0,2)}catch(_){return c.slice(0,2)}}
function nm(o){var t=o.textContent||'';var i=t.indexOf(' - ');return i>0?t.slice(i+3):t}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
var V='<svg class="cpk-v" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
function build(sel){
 if(sel.dataset.cpk)return;sel.dataset.cpk='1';
 var w=el('div','cpk'),b=el('button','cpk-b'),p=el('div','cpk-p'),q=el('input','cpk-q'),l=el('ul','cpk-l');
 b.type='button';b.setAttribute('aria-haspopup','listbox');b.setAttribute('aria-expanded','false');
 var lab=sel.id&&document.querySelector('label[for="'+sel.id+'"]');
 var lid='cpkl_'+(sel.id||Math.random().toString(36).slice(2));l.id=lid;l.setAttribute('role','listbox');b.setAttribute('aria-controls',lid);
 if(lab){lab.id=lab.id||('lb_'+sel.id);b.setAttribute('aria-labelledby',lab.id+' '+(b.id='cpkb_'+sel.id))}
 q.type='search';q.placeholder='Search currency';q.setAttribute('aria-label','Search currency');q.autocomplete='off';
 sel.parentNode.insertBefore(w,sel);w.appendChild(sel);sel.classList.add('cpk-n');sel.tabIndex=-1;sel.setAttribute('aria-hidden','true');
 p.append(q,l);w.append(b,p);
 function face(){var o=sel.options[sel.selectedIndex];if(!o){b.innerHTML='';return}b.innerHTML='';b.append(el('span','cpk-s',sym(o.value)),el('span','cpk-c',o.value),el('span','cpk-t',nm(o)));b.insertAdjacentHTML('beforeend',V)}
 var act=-1;
 function items(){return[].slice.call(l.querySelectorAll('li[data-v]'))}
 function draw(){
  var f=q.value.trim().toLowerCase();l.innerHTML='';var opts=[].slice.call(sel.options).filter(function(o){return o.value});
  var m=opts.filter(function(o){return !f||o.value.toLowerCase().indexOf(f)>=0||nm(o).toLowerCase().indexOf(f)>=0});
  function add(o){var li=el('li');li.dataset.v=o.value;li.setAttribute('role','option');li.setAttribute('aria-selected',String(o.value===sel.value));li.id=lid+'_'+o.value;li.append(el('span','cpk-s',sym(o.value)),el('b',null,o.value),el('span',null,nm(o)));l.appendChild(li)}
  if(!m.length){l.appendChild(el('li','cpk-e','No currency found'));return}
  if(!f&&m.length>12){var top=m.filter(function(o){return POP.indexOf(o.value)>=0});if(top.length){l.appendChild(el('li','cpk-h','Popular'));top.forEach(add);l.appendChild(el('li','cpk-h','All currencies'))}m.filter(function(o){return POP.indexOf(o.value)<0}).forEach(add)}else m.forEach(add);
  act=-1;
 }
 function open(o){w.classList.toggle('open',o);b.setAttribute('aria-expanded',String(o));if(o){q.value='';draw();var s=l.querySelector('[aria-selected=true]');if(s)s.scrollIntoView({block:'nearest'});setTimeout(function(){q.focus()},0)}}
 function pick(v){if(sel.value!==v){sel.value=v;sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}))}face();open(false);b.focus()}
 function hi(i){var it=items();if(!it.length)return;act=(i+it.length)%it.length;it.forEach(function(x,k){x.classList.toggle('act',k===act)});it[act].scrollIntoView({block:'nearest'});q.setAttribute('aria-activedescendant',it[act].id)}
 b.onclick=function(){open(!w.classList.contains('open'))};
 b.onkeydown=function(e){if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open(true)}};
 q.oninput=draw;
 q.onkeydown=function(e){if(e.key==='ArrowDown'){e.preventDefault();hi(act+1)}else if(e.key==='ArrowUp'){e.preventDefault();hi(act-1)}else if(e.key==='Enter'){e.preventDefault();var it=items();var t=it[act]||(it.length===1?it[0]:null);if(t)pick(t.dataset.v)}else if(e.key==='Escape'){e.preventDefault();open(false);b.focus()}else if(e.key==='Tab')open(false)};
 l.onclick=function(e){var li=e.target.closest('li[data-v]');if(li)pick(li.dataset.v)};
 document.addEventListener('click',function(e){if(!w.contains(e.target))open(false)});
 sel.addEventListener('change',face);face();
}
function scan(root){(root.querySelectorAll?root:document).querySelectorAll('select[name=currency]').forEach(build)}
scan(document);
new MutationObserver(function(ms){ms.forEach(function(m){m.addedNodes.forEach(function(n){if(n.nodeType===1){if(n.matches&&n.matches('select[name=currency]'))build(n);else scan(n)}})})}).observe(document.body,{childList:true,subtree:true});
})();
