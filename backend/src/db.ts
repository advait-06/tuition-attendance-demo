import {Pool, type PoolClient} from 'pg';

export function password(admin=false) {
  const value = process.env[admin ? 'LOCAL_ADMIN_PASSWORD' : 'LOCAL_APP_PASSWORD'];
  if (!value || value.length < 20) throw Error('Set separate local passwords in backend/.env');
  return value;
}

export function pool(admin=false, max=5) {
  const db=new Pool({
    host:process.env.CONTAINER_MODE==='1'?'db':'127.0.0.1', port:Number(process.env.LOCAL_DB_PORT || 55432),
    database:'tuition_local', user:admin?'postgres':'tuition_api',
    password:password(admin), max, connectionTimeoutMillis:3000
  });
  db.on("error", () => console.error("Idle database connection closed"));
  return db;
}

// Only pass a server-verified identity. Transaction settings are a trusted
// application boundary, not protection against an arbitrary SQL client.
export async function withTenant<T>(db:Pool, subject:string, institute:string,
  work:(client:PoolClient,role:'admin'|'teacher')=>Promise<T>) {
  const c=await db.connect();
  let discard=false;
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.subject',$1,true), set_config('app.institute',$2,true)",[subject,institute]);
    const role=(await c.query('SELECT tuition.current_role_name() AS role')).rows[0].role;
    if(role!=='admin' && role!=='teacher') throw Error('Membership required');
    const result=await work(c,role);
    await c.query('COMMIT');
    return result;
  } catch(e) {
    try {await c.query('ROLLBACK')} catch {discard=true}
    throw e;
  } finally {c.release(discard)}
}
