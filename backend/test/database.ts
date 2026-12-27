import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,withTenant} from '../src/db.js';

test('isolated tenant transactions',async t=>{
 const owner=pool(true), app=pool(false,1);
 const [a,b,x,y,student,other]=Array.from({length:6},()=>randomUUID());
 const ids=[a,b];
 const run=(sql:string,args:string[]=[])=>withTenant(app,x,a,c=>c.query(sql,args));
 try {
   await owner.query("INSERT INTO tuition.institutes(id,name) VALUES ($1,'Sample A'),($2,'Sample B')",ids);
   await owner.query("INSERT INTO tuition.users VALUES ($1,$1::uuid::text,'Example A'),($2,$2::uuid::text,'Example B')",[x,y]);
   await owner.query("INSERT INTO tuition.memberships VALUES ($1,$3,'admin',true),($2,$4,'teacher',true)",[a,b,x,y]);
   const insert="INSERT INTO tuition.students(institute_id,id,name,class_name) VALUES ($1,$2,'Synthetic','Math')";
   await run(insert,[a,student]);
   await owner.query(insert,[b,other]);
   const read='SELECT id FROM tuition.students';
   await t.test('runtime has no bypass and defaults to empty',async()=>{
     assert.equal((await app.query(read)).rowCount,0);
     assert.equal((await app.query("SELECT rolsuper OR rolbypassrls AS elevated FROM pg_roles WHERE rolname=current_user")).rows[0].elevated,false);
     for(const table of ['migration_batches','migration_items'])assert.equal((await app.query('SELECT * FROM tuition.'+table)).rowCount,0);
     for(const table of ['memberships','users','institutes','face_templates','kiosk_devices','audit_logs'])
       await assert.rejects(app.query('SELECT * FROM tuition.'+table),{code:'42501'});
   });
   await t.test('same connection changes role and institute safely',async()=>{
     assert.deepEqual((await run(read)).rows,[{id:student}]);
     await withTenant(app,y,b,async(c,role)=>{
       assert.equal(role,'teacher');
       assert.deepEqual((await c.query(read)).rows,[{id:other}]);
     });
     assert.equal((await app.query(read)).rowCount,0);
     await assert.rejects(withTenant(app,x,b,async()=>{}),/Membership required/);
   });
   await t.test('reject foreign writes and rollback cleanly',async()=>{
     await assert.rejects(run(insert,[b,randomUUID()]),{code:'42501'});
     await assert.rejects(run('UPDATE tuition.students SET institute_id=$1',[b]),{code:'42501'});
     assert.equal((await run("UPDATE tuition.students SET name='changed' WHERE id=$1",[other])).rowCount,0);
     assert.equal((await app.query(read)).rowCount,0);
   });
   await t.test('composite references and daily uniqueness',async()=>{
     const add="INSERT INTO tuition.attendance_records(institute_id,student_id,attendance_date,class_snapshot,status) VALUES ($1,$2,current_date,'Math','Present') RETURNING id";
     await assert.rejects(run(add,[a,other]),{code:'23503'});
     const record=(await run(add,[a,student])).rows[0].id;
     await assert.rejects(run(add,[a,student]),{code:'23505'});
     const event="INSERT INTO tuition.attendance_events(institute_id,record_id,actor_id,idempotency_key,sequence_no,event_type,method) VALUES ($1,$2,$3,$4,$5,$6,'manual')";
     const key=randomUUID();
     await run(event,[a,record,x,key,'1','checkIn']);
     await assert.rejects(run(event,[a,record,x,key,'2','checkOut']),{code:'23505'});
     await run(event,[a,record,x,randomUUID(),'2','checkOut']);
     await run('UPDATE tuition.students SET active=false,deleted_at=now()');
     assert.equal((await run('SELECT * FROM tuition.attendance_events')).rowCount,2);
   });
   await t.test('revoked access takes effect on next transaction',async()=>{
     await owner.query('UPDATE tuition.memberships SET active=false WHERE institute_id=$1',[a]);
     await assert.rejects(run(read),/Membership required/);
   });
 } finally {
   try {
     for(const table of ['attendance_events','attendance_records','students','memberships'])
       await owner.query('DELETE FROM tuition.'+table+' WHERE institute_id IN ($1,$2)',ids);
     await owner.query('DELETE FROM tuition.users WHERE id IN ($1,$2)',[x,y]);
     await owner.query('DELETE FROM tuition.institutes WHERE id IN ($1,$2)',ids);
   } finally {await Promise.all([owner.end(),app.end()])}
 }
});
