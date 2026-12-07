import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRoomsGate} from './rooms.mjs';
const root=await mkdtemp(join(tmpdir(),'vertex-rooms-'));
const people=[{id:1,login:'alice'},{id:2,login:'bob'},{id:3,login:'carol'}];
const gate=createRoomsGate({storagePath:join(root,'rooms.json'),users:()=>people});
let actor=people[0],service=false;
const server=createServer(async(req,res)=>{if(!await gate.handle(req,res,{user:actor,access:{service},origin:'https://harness.example'})){res.writeHead(404);res.end();}});
await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
async function call(body,headers={}){const response=await fetch(base+(body?'/api/rooms/act':'/api/rooms/state'),{method:body?'POST':'GET',headers:{'content-type':'application/json',origin:'https://harness.example','x-harness':'1',...headers},body:body?JSON.stringify(body):undefined});return {status:response.status,...await response.json()};}
let room;
await test('only authenticated humans can access rooms, and mutations require the signed-in origin',async()=>{
 actor=null;assert.equal((await call()).status,403);actor=people[0];service=true;assert.equal((await call()).status,403);service=false;
 assert.equal((await call({action:'create',title:'Project'},{origin:'https://other.example'})).status,403);
 assert.equal((await call({action:'create',title:'Project'},{'x-harness':''})).status,403);
 const result=await call({action:'create',title:'Project'});assert.equal(result.status,200);room=result.room;assert.equal(room.ownerId,'1');
});
await test('room content is inaccessible to nonmembers and stale revisions cannot mutate it',async()=>{
 actor=people[1];assert.equal((await call()).rooms.length,0);assert.equal((await call({action:'share',id:room.id,revision:room.revision,title:'intrude',body:'x',kind:'note',confirmShare:true})).status,404);
 actor=people[0];assert.equal((await call({action:'member.add',id:room.id,revision:0,login:'bob'})).status,409);
 const added=await call({action:'member.add',id:room.id,revision:room.revision,login:'bob'});assert.equal(added.status,200);room=added.room;
 actor=people[1];assert.equal((await call()).rooms.length,1);
 assert.equal((await call({action:'member.add',id:room.id,revision:room.revision,login:'carol'})).status,403);
});
await test('sharing requires a reviewed snapshot and rejects credential material and hostile source links',async()=>{
 const body={action:'share',id:room.id,revision:room.revision,kind:'decision',title:'Decision',body:'Use this approach.'};
 assert.equal((await call(body)).status,400);
 assert.equal((await call({...body,confirmShare:true,body:'API_TOKEN=abcdefg123456'})).status,400);
 assert.equal((await call({...body,confirmShare:true,kind:'recipe'})).status,400);
 assert.equal((await call({...body,confirmShare:true,sources:[{label:'Source',url:'javascript:alert(1)'}]})).status,400);
 assert.equal((await call({...body,confirmShare:true,sources:[{label:'Source',url:'https://example.test/?token=secret'}]})).status,400);
 const shared=await call({...body,confirmShare:true,sources:[{label:'Design',url:'https://example.test/design'}]});assert.equal(shared.status,200);room=shared.room;assert.equal(room.items[0].authorId,'2');
 const disk=await readFile(join(root,'rooms.json'),'utf8');assert(!disk.includes('API_TOKEN'));assert(!disk.includes('javascript:'));
});
await test('removing membership revokes access immediately, and other members cannot unshare an author’s item',async()=>{
 actor=people[0];room=(await call({action:'member.add',id:room.id,revision:room.revision,login:'carol'})).room;
 actor=people[2];assert.equal((await call({action:'unshare',id:room.id,revision:room.revision,itemId:room.items[0].id})).status,403);
 actor=people[0];room=(await call({action:'member.remove',id:room.id,revision:room.revision,memberId:'2'})).room;
 actor=people[1];assert.equal((await call()).rooms.length,0);assert.equal((await call({action:'unshare',id:room.id,revision:room.revision,itemId:room.items[0].id})).status,404);
 actor=people[0];const removed=await call({action:'unshare',id:room.id,revision:room.revision,itemId:room.items[0].id});assert.equal(removed.room.items.length,0);room=removed.room;
});
await test('concurrent changes to one revision admit only one writer',async()=>{
 const results=await Promise.all([call({action:'rename',id:room.id,revision:room.revision,title:'First'}),call({action:'rename',id:room.id,revision:room.revision,title:'Second'})]);
 assert.deepEqual(results.map((item)=>item.status).sort(),[200,409]);
});
await test('a workflow is shared as its own kind of item',async()=>{
 actor=people[0];const made=(await call({action:'create',title:'Workflows'})).room;
 const flow=await call({action:'share',id:made.id,revision:made.revision,confirmShare:true,kind:'workflow',title:'Release notes',body:JSON.stringify({format:'vertex-workflow/1',name:'Release notes',steps:[{prompt:'Write them'}]})});
 assert.equal(flow.status,200);assert.equal(flow.room.items[0].kind,'workflow');assert.equal(JSON.parse(flow.room.items[0].body).steps.length,1);
});
await test('corrupt shared storage fails closed instead of resetting access state',async()=>{
 await writeFile(join(root,'rooms.json'),'{invalid');assert.equal((await call()).status,500);
});
await new Promise((resolve)=>server.close(resolve));gate.dispose();await rm(root,{recursive:true,force:true});
