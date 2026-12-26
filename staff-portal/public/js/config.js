// Staff Portal settings for the browser. These Firebase values are public by design;
// they are protected by Firebase "Authorized domains" and by the server checking every request.
export const CONFIG = {
  // Leave empty when the website and API are on the same address (recommended).
  // If you upload the website to Cloudflare Pages separately, put the API address here,
  // e.g. "https://richnation-staff-portal.<your-account>.workers.dev"
  API_BASE: '',

  FIREBASE: {
    apiKey: 'AIzaSyBpqCj9aucq99NeVHQhUYXNLr_nMQ_4kgw',
    authDomain: 'richnation-mall-71294.firebaseapp.com',
    projectId: 'richnation-mall-71294',
    appId: '1:813434705858:web:0834775ad9aa6c327ee85b',
  },

  COMPANY: 'RichNation Global Limited',
  IDLE_LOGOUT_MINUTES: 10,
};
