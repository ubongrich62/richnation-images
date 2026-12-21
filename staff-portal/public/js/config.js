// Staff Portal settings for the browser. These Firebase values are public by design;
// they are protected by Firebase "Authorized domains" and by the server checking every request.
export const CONFIG = {
  // Leave empty when the website and API are on the same address (recommended).
  // If you upload the website to Cloudflare Pages separately, put the API address here,
  // e.g. "https://richnation-staff-portal.<your-account>.workers.dev"
  API_BASE: '',

  FIREBASE: {
    apiKey: 'REPLACE_WITH_FIREBASE_API_KEY',
    authDomain: 'REPLACE_WITH_PROJECT_ID.firebaseapp.com',
    projectId: 'REPLACE_WITH_PROJECT_ID',
    appId: 'REPLACE_WITH_FIREBASE_APP_ID',
  },

  COMPANY: 'RichNation Global Limited',
  IDLE_LOGOUT_MINUTES: 30,
};
