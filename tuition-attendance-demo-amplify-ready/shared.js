(() => {
  const dbName = 'classroom-attendance-persistent-v2';
  const legacyKey = 'classroom-attendance-pages-demo-v1';
  const localServer = ['localhost', '127.0.0.1'].includes(location.hostname);
  const localDay = date => { const d = date || new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const displayTime = value => value ? new Date(value).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}) : '';
  function openDb() { return new Promise((resolve,reject) => { const req=indexedDB.open(dbName,1); req.onupgradeneeded=()=>req.result.createObjectStore('items'); req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error); }); }
  async function dbGet(key) { const db=await openDb(); return new Promise((resolve,reject)=>{const tx=db.transaction('items','readonly'),req=tx.objectStore('items').get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);}); }
  async function dbPut(key,value) { const db=await openDb(); return new Promise((resolve,reject)=>{const tx=db.transaction('items','readwrite');tx.objectStore('items').put(value,key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);}); }
  const empty = () => ({students:[],records:[],plannedAbsences:[],admin:{name:'Demo Administrator',email:'demo@example.test'},settings:{checkoutRequired:false,absenceThreshold:3,classDays:[1,2,3,4,5,6]}});
  function normalizeRecord(row) {
    if (Array.isArray(row.events)) return {...row,events:row.events};
    const events=[];
    if (row.time) events.push({type:'checkIn',at:row.checkedInAt || '',time:row.time,method:'manual',by:row.by || 'Administrator'});
    if (row.checkedOutTime) events.push({type:'checkOut',at:row.checkedOutAt || '',time:row.checkedOutTime,method:'manual',by:row.checkedOutBy || row.by || 'Administrator'});
    return {...row,events};
  }
  function normalize(state) { const base=empty();return {...base,...state,records:(state.records||[]).map(normalizeRecord),plannedAbsences:Array.isArray(state.plannedAbsences)?state.plannedAbsences:[],settings:{...base.settings,...state.settings}}; }
  async function getState() {
    if (localServer) { const response=await fetch('/api/state');if(!response.ok)throw new Error('Could not load attendance data.');return normalize(await response.json()); }
    let state=await dbGet('state');
    if (!state) { try { const old=JSON.parse(localStorage.getItem(legacyKey)||'null');if(old&&Array.isArray(old.students)&&Array.isArray(old.records))state=old; } catch {} }
    state=normalize(state||empty());await dbPut('state',state);return state;
  }
  async function saveState(state) { const clean=normalize(state);if(localServer){const response=await fetch('/api/state',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(clean)});if(!response.ok)throw new Error((await response.json()).error||'Could not save attendance data.');return clean;}await dbPut('state',clean);return clean; }
  async function markEvent(studentId, action, method='manual') {
    const date=localDay();
    if(localServer){const response=await fetch('/api/attendance',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({studentId,date,action,method})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not record attendance.');return normalizeRecord(result);}
    const state=await getState(),student=state.students.find(s=>s.id===studentId&&s.active!==false);if(!student)throw new Error('Student is not active.');
    let row=state.records.find(r=>r.studentId===studentId&&r.date===date);if(!row){row={id:crypto.randomUUID(),studentId,date,cls:student.cls,by:state.admin.name,status:new Date().getHours()>16?'Late':'Present',events:[]};state.records.push(row);}
    const last=row.events[row.events.length-1],expected=last?.type==='checkIn'?'checkOut':'checkIn';if(action!==expected)throw new Error(`Next event must be ${expected==='checkIn'?'check-in':'check-out'}.`);
    const now=new Date(),event={type:action,at:now.toISOString(),time:displayTime(now.toISOString()),method,by:state.admin.name};row.events.push(event);row.time=row.events.find(e=>e.type==='checkIn')?.time||'';row.checkedOutTime=row.events.at(-1)?.type==='checkOut'?row.events.at(-1).time:'';await saveState(state);return row;
  }
  async function saveSettings(patch) { const state=await getState();state.settings={...state.settings,...patch};if(localServer){const response=await fetch('/api/settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(state.settings)});if(!response.ok)throw new Error('Could not save settings.');return (await response.json()).settings;}await saveState(state);return state.settings; }
  async function addPlannedAbsence(item) { const state=await getState();const entry={id:crypto.randomUUID(),...item,createdAt:new Date().toISOString()};if(localServer){const response=await fetch('/api/planned-absences',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(item)});const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not save planned absence.');return result;}state.plannedAbsences.push(entry);await saveState(state);return entry; }
  async function removePlannedAbsence(id) { const state=await getState();if(localServer){const response=await fetch(`/api/planned-absences/${encodeURIComponent(id)}`,{method:'DELETE'});if(!response.ok)throw new Error('Could not remove planned absence.');return;}state.plannedAbsences=state.plannedAbsences.filter(x=>x.id!==id);await saveState(state); }
  const lastEvent=row=>row?.events?.at(-1)||null;
  window.AttendanceStore={getState,saveState,markEvent,saveSettings,addPlannedAbsence,removePlannedAbsence,lastEvent,localDay,normalizeRecord};
})();
