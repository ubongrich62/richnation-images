// Staff Portal settings for the browser. These Firebase values are public by design;
// they are protected by Firebase "Authorized domains" and by the server checking every request.
export const CONFIG = {
  // Leave empty when the website and API are on the same address (recommended).
  // If you upload the website to Cloudflare Pages separately, put the API address here,
  // e.g. "https://richnation-staff-portal.<your-account>.workers.dev"
  API_BASE: '',

  FIREBASE: {
    apiKey: 'AIzaSyDcDfDfnEGtnLhSDTd0Dwb-2h8JY3Se-NA',
    authDomain: 'richnationai.firebaseapp.com',
    projectId: 'richnationai',
    appId: '1:917492729097:web:6f1217702874c18204bfd8',
  },

  COMPANY: 'RichNation Global Limited',
  IDLE_LOGOUT_MINUTES: 30,
};
