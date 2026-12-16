// ---- display preference (dark / light), remembered on this device, applies to the whole site
let THEME='dark',SAVED=false;try{const t=localStorage.getItem('ubong_theme');if(t==='light'||t==='dark'){THEME=t;SAVED=true}}catch(_){}
function applyTheme(){document.documentElement.setAttribute('data-theme',THEME);document.querySelectorAll('.thm [data-th]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.th===THEME)));const t=$('#thmt');if(t)t.setAttribute('aria-label','Display: '+THEME+'. Switch to '+(THEME==='dark'?'light':'dark')+' mode')}
function setTheme(x){THEME=x;SAVED=true;try{localStorage.setItem('ubong_theme',x)}catch(_){}applyTheme()}
document.querySelectorAll('.thm [data-th]').forEach(b=>b.onclick=()=>setTheme(b.dataset.th));
$('#thmt').onclick=()=>setTheme(THEME==='dark'?'light':'dark');
applyTheme();
