import { readFileSync, writeFileSync } from "node:fs";
const read = (p) => readFileSync(p, "utf8");
const page = read("owner.html")
  .replace("/owner.js", "/api/owner/dashboard.js")
  .replace("<header>", '<header><button id="logout">Sign out</button>');
const script =
  read("owner.js")
    .replace('history.replaceState(null, "", "/");', "")
    .replace('"/manage"', '"/api/owner/manage"')
    .replace('Authorization: "Bearer " + token,', "")
    .replace(
      "const data = await r.json();",
      'if(r.status===401){location.replace("/owner");throw Error("Session expired")}const data = await r.json();',
    ) +
  `
get("logout").onclick=async()=>{
 try{const res=await fetch('/api/owner/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(!res.ok) throw Error();location.replace('/owner')}catch{get('status').textContent='Sign-out failed. Retry.'}
};
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});`;
writeFileSync(
  "src/owner-assets.js",
  "export const ownerPage=" +
    JSON.stringify(page) +
    ";\nexport const ownerScript=" +
    JSON.stringify(script) +
    ";\n",
);
