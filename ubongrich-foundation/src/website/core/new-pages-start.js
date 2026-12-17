// Draw the new pages once at start: when the content came from this device's copy, the style engine may already
// have run before these pages were loaded. Each page draws again whenever fresh content arrives.
(window.ubNewPages||[]).forEach(f=>{try{f()}catch(e){console.error(e)}});
