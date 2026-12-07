import assert from 'node:assert/strict';
import {after,test} from 'node:test';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createMcpGate,redactPath,TOOLS} from './mcp.mjs';

const root=await mkdtemp(join(tmpdir(),'vertex-mcp-'));
const file=join(root,'mcp-keys.json');
const people={alice:{id:1,login:'alice',role:'admin'},bob:{id:2,login:'bob',role:'member'}};
const dsh=[],audit=[];
let running=2,clock=Date.parse('2026-11-10T12:00:00Z');
const gate=createMcpGate({storagePath:file,publicOrigin:'https://harness.example',getUser:(login)=>people[login]??null,audit:(entry)=>audit.push(entry),now:()=>clock,pollMs:5,version:'test',
 status:async(user)=>({up:true,you:user.login}),
 callDsh:async(user,request)=>{dsh.push({login:user.login,...request});
  if(request.path==='/api/missions/state')return {missions:[{id:'m1',title:'Old',status:'verified',checks:[{},{}],sessionIds:['s1']},{id:'m2',title:'New',status:'running',checks:[]}]};
  const body=request.body;
  if(body.action==='session.read'){if(body.sessionId==='missing')throw Object.assign(new Error('Session not found.'),{status:404});if(body.sessionId==='broken')throw new Error('ECONNREFUSED 127.0.0.1:3080');return {sessionId:body.sessionId,running:running-->0,lastAnswer:'Done.'};}
  if(body.action==='session.start')return {sessionId:'new-1',title:'T'};
  return {ok:body.action};}});
const server=createServer(async(req,res)=>{if(!await gate.handle(req,res)){res.writeHead(404);res.end();}});
await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
let secret,keyId;
async function rpc(message,{key=secret,path='/__mcp',method='POST'}={}){const response=await fetch(base+path,{method,headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(key?{authorization:`Bearer ${key}`}:{})},body:method==='POST'?JSON.stringify(message):undefined});const text=await response.text();return {status:response.status,headers:response.headers,body:text?JSON.parse(text):null};}
const call=async(name,args={},options)=>{const out=await rpc({jsonrpc:'2.0',id:7,method:'tools/call',params:{name,arguments:args}},options);return {...out.body.result,json:out.body.result?.isError?null:JSON.parse(out.body.result.content[0].text)};};

await test('a key is made by its person, shown once, and only its hash is kept',async()=>{
 await assert.rejects(()=>gate.create(people.alice,''),/Name/);
 const made=await gate.create(people.alice,'Claude app');secret=made.secret;keyId=made.key.id;
 assert.match(secret,/^vxh_[A-Za-z0-9_-]{43}$/);assert.equal(made.url,'https://harness.example/__mcp');assert.equal(made.urlWithKey,`https://harness.example/__mcp/${secret}`);assert.equal(made.key.hash,undefined);
 assert.ok(!(await readFile(file,'utf8')).includes(secret));
 const mine=await gate.list(people.alice);assert.equal(mine.keys.length,1);assert.equal(mine.keys[0].name,'Claude app');assert.equal(mine.keys[0].hash,undefined);
 assert.equal((await gate.list(people.bob)).keys.length,0);await assert.rejects(()=>gate.revoke(people.bob,keyId),/not found/);
 assert.equal(redactPath(`/__mcp/${secret}`),'/__mcp/<key>');assert.equal(redactPath('/__mcp'),'/__mcp');
});

await test('nothing answers without a valid key, and the door only takes POST',async()=>{
 const init={jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'t',version:'1'}}};
 const none=await rpc(init,{key:''});assert.equal(none.status,401);assert.match(none.headers.get('www-authenticate'),/^Bearer/);
 assert.equal((await rpc(init,{key:'vxh_'+'a'.repeat(43)})).status,401);assert.equal((await rpc(init,{key:'nope'})).status,401);
 assert.equal((await rpc(init,{key:'',path:'/__mcp/'+'vxh_'+'b'.repeat(43)})).status,401);
 const get=await rpc(null,{method:'GET'});assert.equal(get.status,405);assert.equal(get.headers.get('allow'),'POST');
 assert.equal(dsh.length,0);
});

await test('the protocol: initialize, a notification, ping, the tool list, unknown methods, a batch',async()=>{
 const init=await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26'}});
 assert.equal(init.status,200);assert.equal(init.body.result.protocolVersion,'2025-03-26');assert.equal(init.body.result.serverInfo.name,'vertex-harness');assert.deepEqual(init.body.result.capabilities,{tools:{listChanged:false}});
 assert.equal((await rpc({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2099-01-01'}})).body.result.protocolVersion,'2025-06-18');
 const note=await rpc({jsonrpc:'2.0',method:'notifications/initialized'});assert.equal(note.status,202);assert.equal(note.body,null);
 assert.deepEqual((await rpc({jsonrpc:'2.0',id:'p',method:'ping'})).body,{jsonrpc:'2.0',id:'p',result:{}});
 const list=await rpc({jsonrpc:'2.0',id:2,method:'tools/list'},{key:'',path:`/__mcp/${secret}`});
 assert.deepEqual(list.body.result.tools.map((tool)=>tool.name),['harness_status','list_sessions','start_session','send_prompt','read_session','list_missions']);
 for(const tool of TOOLS){assert.equal(tool.inputSchema.type,'object');assert.ok(tool.description.length>40);}
 assert.equal((await rpc({jsonrpc:'2.0',id:3,method:'resources/list'})).body.error.code,-32601);
 assert.equal((await rpc({id:3,method:'ping'})).body.error.code,-32600);
 const bad=await fetch(base+'/__mcp',{method:'POST',headers:{authorization:`Bearer ${secret}`},body:'{'});assert.equal(bad.status,400);assert.equal((await bad.json()).error.code,-32700);
 const batch=await rpc([{jsonrpc:'2.0',id:1,method:'ping'},{jsonrpc:'2.0',method:'notifications/initialized'}]);assert.equal(batch.body.length,1);
});

await test('tools act as the key owner in their own harness, and what changes something is audited',async()=>{
 assert.deepEqual((await call('harness_status')).json,{up:true,you:'alice'});
 assert.deepEqual((await call('list_sessions')).json,{ok:'sessions.list'});assert.equal(dsh.at(-1).login,'alice');assert.equal(dsh.at(-1).path,'/api/workbench/remote');
 const before=audit.length;
 const started=await call('start_session',{prompt:'Run the suite',workspace:'demo'});assert.equal(started.json.sessionId,'new-1');
 assert.equal(dsh.at(-1).body.prompt,'Run the suite');assert.equal(dsh.at(-1).body.workspace,'demo');assert.match(dsh.at(-1).body.requestId,/^[0-9a-f-]{36}$/);
 await call('send_prompt',{sessionId:'new-1',prompt:'Also lint'});assert.equal(dsh.at(-1).body.action,'session.send');
 assert.equal(audit.length,before+2);assert.deepEqual(audit.at(-1),{who:'alice',kind:'mcp',detail:'send_prompt through the key "Claude app" on new-1'});
 const missions=(await call('list_missions')).json.missions;assert.deepEqual(missions.map((m)=>m.title),['New','Old']);assert.equal(missions[1].checks,2);assert.equal(dsh.at(-1).method,'GET');
 assert.equal((await rpc({jsonrpc:'2.0',id:9,method:'tools/call',params:{name:'delete_everything'}})).body.error.code,-32602);
});

await test('read_session can wait for the turn to end, and a failure is an answer the model reads',async()=>{
 running=2;const calls=dsh.length;
 const now=await call('read_session',{sessionId:'s1'});assert.equal(now.json.running,true);assert.equal(dsh.length,calls+1);
 running=2;const waited=await call('read_session',{sessionId:'s1',wait_seconds:30});assert.equal(waited.json.running,false);assert.equal(waited.json.lastAnswer,'Done.');
 const missing=await call('read_session',{sessionId:'missing'});assert.equal(missing.isError,true);assert.equal(missing.content[0].text,'Session not found.');
 const broken=await call('read_session',{sessionId:'broken'});assert.equal(broken.isError,true);assert.doesNotMatch(broken.content[0].text,/ECONNREFUSED|127\.0\.0\.1/);
});

await test('a key is limited to sixty calls a minute, counts its use, and stops with its person or a revocation',async()=>{
 clock+=60_000;for(let i=0;i<60;i++)assert.notEqual((await call('harness_status')).isError,true);
 const over=await call('harness_status');assert.equal(over.isError,true);assert.match(over.content[0].text,/Too many calls/);
 clock+=60_000;assert.notEqual((await call('harness_status')).isError,true);
 const mine=(await gate.list(people.alice)).keys[0];assert.ok(mine.calls>=60,JSON.stringify(mine));assert.equal(mine.lastUsedAt,new Date(clock).toISOString());
 const saved=people.alice;people.alice={...saved,id:99};assert.equal((await rpc({jsonrpc:'2.0',id:1,method:'ping'})).status,401);
 delete people.alice;assert.equal((await rpc({jsonrpc:'2.0',id:1,method:'ping'})).status,401);people.alice=saved;
 assert.equal((await rpc({jsonrpc:'2.0',id:1,method:'ping'})).status,200);
 assert.equal((await gate.revoke(people.alice,keyId)).name,'Claude app');assert.equal((await rpc({jsonrpc:'2.0',id:1,method:'ping'})).status,401);
 for(let i=0;i<10;i++)await gate.create(people.alice,`k${i}`);await assert.rejects(()=>gate.create(people.alice,'one more'),/limit/);
});

// After the last test, not while they run: the top level ends before node:test runs them.
after(async()=>{await new Promise((r)=>server.close(r));await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});});
