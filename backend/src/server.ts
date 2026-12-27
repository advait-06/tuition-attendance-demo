import {createServer} from 'node:http';
import {pool} from './db.js';
const db=pool();
const server=createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'||req.url!=='/health'){
    res.writeHead(404).end('{}');
    return;
  }
  try {
    await db.query('SELECT 1 FROM tuition.students LIMIT 0');
    res.end('{"status":"ok"}');
  } catch {res.writeHead(503).end('{"status":"unavailable"}')}
});
server.listen(Number(process.env.PORT||3100),process.env.CONTAINER_MODE==='1'?'0.0.0.0':'127.0.0.1');
