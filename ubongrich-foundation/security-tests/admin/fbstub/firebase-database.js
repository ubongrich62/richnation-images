export const getDatabase=()=>({});export const ref=(d,p)=>({p:p||''});
const snap=(v)=>({val:()=>v,exists:()=>v!=null,forEach(){},key:'k'});
export async function get(r){if(/^admins\//.test(r.p))return snap(true);return snap(null)}
export async function set(){}export async function remove(){}export async function update(){}export function push(){return{key:'k'+Math.random().toString(36).slice(2)}}
export const query=(r)=>r,orderByChild=()=>0,orderByKey=()=>0,limitToLast=()=>0,startAt=()=>0;
