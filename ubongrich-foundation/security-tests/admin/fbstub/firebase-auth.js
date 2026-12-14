const W=window.__FB||(window.__FB={});
W.users=W.users||{'boss@f.org':{pw:'Right-Pass-123!',uid:'U1',mfa:false},'mfa@f.org':{pw:'Right-Pass-123!',uid:'U2',mfa:true}};
W.log=W.log||[];
const cbs=[];let cur=null;
const mkUser=(u,email)=>({uid:u.uid,email,_u:u,async getIdToken(){return 'tok-'+u.uid},async getIdTokenResult(){return{token:'tok-'+u.uid,authTime:new Date(W.authTime||Date.now()).toUTCString()}}});
const fire=()=>cbs.forEach(f=>f(cur));
const err=(code)=>{const e=new Error(code);e.code=code;return e};
export const getAuth=()=>({get currentUser(){return cur}});
export function onAuthStateChanged(a,f){cbs.push(f);setTimeout(()=>f(cur),0);return()=>{}}
export async function signInWithEmailAndPassword(a,em,pw){W.log.push('signin:'+em);const u=W.users[em];if(!u||u.pw!==pw)throw err('auth/invalid-credential');W.authTime=Date.now();
 if(u.mfa){const e=err('auth/multi-factor-auth-required');e._em=em;throw e}cur=mkUser(u,em);fire();return{user:cur}}
export async function signOut(){W.log.push('signout');cur=null;fire()}
export async function sendPasswordResetEmail(){}
export function getMultiFactorResolver(a,e){return{hints:[{uid:'f1',factorId:'totp',displayName:'Authenticator app'}],async resolveSignIn(as){if(as.code!=='123456')throw err('auth/invalid-verification-code');const u=W.users[e._em];cur=mkUser(u,e._em);fire();return{user:cur}}}}
export const TotpMultiFactorGenerator={FACTOR_ID:'totp',assertionForSignIn:(uid,code)=>({uid,code}),assertionForEnrollment:(s,code)=>({code}),async generateSecret(){return{secretKey:'JBSWY3DPEHPK3PXPJBSWY3DP',generateQrCodeUrl:(a,i)=>'otpauth://totp/'+encodeURIComponent(i+':'+a)+'?secret=JBSWY3DPEHPK3PXP&issuer='+encodeURIComponent(i)}}};
export function multiFactor(u){return{enrolledFactors:u._u.factors||[],async getSession(){return{}},async enroll(as,name){if(as.code!=='123456')throw err('auth/invalid-verification-code');u._u.factors=[{uid:'f1',displayName:name,enrollmentTime:new Date().toUTCString()}];W.log.push('enrolled')},async unenroll(){u._u.factors=[]}}}
export const EmailAuthProvider={credential:(e,p)=>({e,p})};
export async function reauthenticateWithCredential(u,c){if(c.p!==u._u.pw)throw err('auth/wrong-password')}
export async function updatePassword(u,p){u._u.pw=p;W.log.push('pwchanged')}
