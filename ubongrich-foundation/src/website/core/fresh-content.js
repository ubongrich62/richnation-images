// ---- show the page only once the latest version is applied (no more old content flashing first)
const SITE_CACHE='ubong_site_v2';
function saveSiteCache(){try{localStorage.setItem(SITE_CACHE,JSON.stringify(S))}catch(_){}}
function siteReveal(){if(window.__rv)window.__rv()}
(function(){let c=null;try{c=JSON.parse(localStorage.getItem(SITE_CACHE)||'null')}catch(_){}
if(c&&typeof c==='object'){S=Object.assign({text:{},img:{},videos:{},settings:{}},c);S._cached=1;try{applyText();applySettings();IM.forEach(im=>{const v=S.img&&S.img[im._k];if(v)setImg(im,v)});applyEngine()}catch(e){console.error(e)}
Promise.resolve().then(()=>Promise.resolve()).then(siteReveal)}
else{applyEngine2Defaults();if(!FIREBASE_CONFIG)siteReveal()}})();
function applyEngine2Defaults(){try{renderScriptures();renderShowroom()}catch(e){console.error(e)}}

