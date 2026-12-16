// ---------- data
async function loadDon(force){if(DON&&!force)return DON;const s=await getDocs(query(collection(fs,'donations'),orderBy('createdAt','desc'),limit(500)));DON=s.docs.map(d=>({_id:d.id,...conv(d.data())}));return DON}
async function loadSet(){if(SET)return SET;try{const d=await getDoc(doc(fs,'donationSettings','main'));SET=d.exists()?conv(d.data()):{}}catch(_){SET={}}return SET}
