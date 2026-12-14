const snap=(id,d)=>({id,exists:()=>!!d,data:()=>d||{}});
export const getFirestore=()=>({});export const collection=(...a)=>({p:a.slice(1).join('/')});export const doc=(...a)=>({p:a.slice(1).join('/')});
export async function getDoc(r){if(/^admins\//.test(r.p))return snap(r.p,{role:'owner'});return snap(r.p,null)}
export async function getDocs(){return{docs:[],size:0,empty:true,forEach(){}}}
export const query=(c)=>c,orderBy=()=>0,limit=()=>0,where=()=>0;
export async function updateDoc(){}export async function setDoc(){}export async function addDoc(){return{id:'x'}}export async function deleteDoc(){}
export const arrayUnion=(...a)=>a,serverTimestamp=()=>new Date();export async function getCountFromServer(){return{data:()=>({count:0})}}
