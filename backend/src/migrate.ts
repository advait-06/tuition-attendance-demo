import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {escapeLiteral} from 'pg';
import {pool,password} from './db.js';

const db=pool(true);
const c=await db.connect();
try {
  await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock(415991)');
  if(password()===password(true)) throw Error('Use distinct passwords');
  if(!(await c.query("SELECT 1 FROM pg_roles WHERE rolname='tuition_api'")).rowCount)
    await c.query('CREATE ROLE tuition_api LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD '+escapeLiteral(password()));
  await c.query('CREATE TABLE IF NOT EXISTS public.schema_migrations(name text PRIMARY KEY, checksum text NOT NULL)');
  for(const file of (await readdir('migrations')).filter(f=>/^\d+_.*\.sql$/.test(f)).sort()){
    const sql=await readFile('migrations/'+file,'utf8');
    const checksum=createHash('sha256').update(sql).digest('hex');
    const old=await c.query('SELECT checksum FROM public.schema_migrations WHERE name=$1',[file]);
    if(old.rowCount){
      if(old.rows[0].checksum!==checksum) throw Error('Applied migration changed: '+file);
      continue;
    }
    await c.query(sql);
    await c.query('INSERT INTO public.schema_migrations VALUES ($1,$2)',[file,checksum]);
    console.log('Applied',file);
  }
  await c.query('COMMIT');
} catch(e) {
  await c.query('ROLLBACK');
  throw e;
} finally {c.release(); await db.end()}
