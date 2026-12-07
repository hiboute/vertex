import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {apply,contextSnapshot,cutTurn,feedView,handoffText,remoteView,RESUME_NOTE,shareText,validateCapture} from './index.js';
import {createStore} from '../lib/store.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const root=await mkdtemp(join(tmpdir(),'vertex-workbench-'));
const routes=new Map(),handlers=new Map(),messages=[],uploads=[],created=[];
let history=[{seq:1,type:'turn/end',time:Date.now(),data:{reason:{kind:'completed'}}}];
let projected=[{role:'system',source:{kind:'system-prompt'},content:[{type:'text',text:'Use project instructions.'}]}];
const ctx={connection:{fetch:{register:(route)=>routes.set(route.path,route)}},on:(name,fn)=>handlers.set(name,fn),effect:()=>{},
  ...withSessionQuery({list:async()=>({items:[{sessionId:'session-1',running:false,blank:false,updatedAt:Date.now(),projections:{values:{title:'Existing task',userQuestions:{active:[]}}}}]}),inspect:async()=>({events:history}),create:async(request)=>{created.push(request);return {sessionId:request.sessionId};},rename:async()=>{},prompt:async(request)=>{messages.push(request);}}),
  workspaceRegistry:{list:()=>[{id:'project-1',title:'Project one',path:root}],get:(id)=>id==='project-1'?{id,path:root}:null},
  sessions:{get:()=>({deriveMessages:()=>projected})},
  fileUploads:{uploadStream:async(request)=>{let bytes=0;for await(const chunk of request.data)bytes+=chunk.length;uploads.push({sessionId:request.sessionId,bytes,name:request.name});return {receiptId:'receipt-'+uploads.length};}}
};
apply(ctx,{storePath:join(root,'state.json')});
async function call(path,body){const url=new URL(path,'http://localhost');const route=routes.get(url.pathname);assert(route,`missing ${url.pathname}`);const response=await route.fetch(new Request(url,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined}));return {status:response.status,...await response.json()};}

await test('capture admits attachments and a project to one durable prompt, with idempotent retry',async()=>{
 const body={requestId:'capture-request-0001',title:'Review screenshot',text:'Inspect this image',workspaceId:'project-1',files:[{name:'image.png',data:Buffer.from('image-data').toString('base64')}]};
 const result=await call('/api/workbench/capture',body);assert.equal(result.status,200);assert.equal(result.capture.status,'queued');assert.equal(created[0].workspaceId,'project-1');assert.equal(messages[0].content[1].receiptId,'receipt-1');assert.equal(uploads[0].bytes,10);
 const again=await call('/api/workbench/capture',body);assert.equal(again.capture.sessionId,result.capture.sessionId);assert.equal(messages.length,1);
 assert.equal((await call('/api/workbench/capture',{...body,text:'different'})).status,409);
 assert.equal((await stat(join(root,'state.json'))).mode&0o777,0o600);
});
await test('concurrent capture admission does not duplicate the session or prompt',async()=>{
 const before=created.length;const body={requestId:'capture-concurrent-1',text:'one job'};
 const results=await Promise.all([call('/api/workbench/capture',body),call('/api/workbench/capture',body)]);
 assert.equal(created.length,before+1);assert.equal(results[0].capture.sessionId,results[1].capture.sessionId);
});
await test('capture validation rejects paths, oversize uploads, invalid URLs and absent workspaces',async()=>{
 assert.throws(()=>validateCapture({requestId:'capture-invalid-001',files:[{name:'../secret',data:'eA=='}]}),/paths/);
 assert.throws(()=>validateCapture({requestId:'capture-invalid-001',url:'javascript:alert(1)'}),/HTTP/);
 assert.throws(()=>validateCapture({requestId:'capture-invalid-001',files:[{name:'x',data:'not base64!'}]}),/base64/);
 assert.equal((await call('/api/workbench/capture',{requestId:'capture-invalid-001',text:'hello',workspaceId:'missing'})).status,409);
});
await test('failed capture retains its session and can be retried under the same request identity',async()=>{
 const saved=ctx.sessionController.prompt;let fail=true;
 ctx.sessionController.prompt=async(request)=>{if(fail)throw new Error('provider unavailable');return saved(request);};
 const body={requestId:'capture-retry-00001',text:'Do this'};const failure=await call('/api/workbench/capture',body);assert.equal(failure.status,500);
 const state=await call('/api/workbench/state');const capture=state.captures.find((item)=>item.id===body.requestId);assert.equal(capture.status,'failed');assert(state.attention.some((item)=>item.kind==='capture'));
 fail=false;const retried=await call('/api/workbench/capture',body);assert.equal(retried.capture.sessionId,capture.sessionId);assert.equal(retried.capture.status,'queued');ctx.sessionController.prompt=saved;
});
await test('review acknowledgement binds to the currently observed event and never approves upstream work',async()=>{
 const state=await call('/api/workbench/state');const item=state.attention.find((item)=>item.kind==='completed');assert(item);
 assert.equal((await call('/api/workbench/act',{action:'acknowledge',id:item.id,revision:'stale'})).status,409);
 assert.equal((await call('/api/workbench/act',{action:'acknowledge',id:item.id,revision:item.revision})).status,200);
 assert(!(await call('/api/workbench/state')).attention.some((row)=>row.id===item.id));
 history=[{seq:2,type:'turn/end',time:Date.now(),data:{reason:{kind:'error',error:{message:'failed verification'}}}}];
 const next=(await call('/api/workbench/state')).attention.find((row)=>row.kind==='interrupted');assert(next);assert.notEqual(next.id,item.id);
});
await test('approval observer delegates the exact decision and withdraws on settlement',async()=>{
 let resolve;const decision=new Promise((done)=>resolve=done);let delegated=0;
 const observed=handlers.get('approval/request')({agent:{session:{id:'session-1'}},toolName:'publish',reason:'Review deployment'},()=>{delegated++;return decision;});
 await Promise.resolve();const item=(await call('/api/workbench/state')).attention.find((item)=>item.kind==='approval');assert(item);assert.equal(delegated,1);
 assert.equal((await call('/api/workbench/act',{action:'acknowledge',id:item.id,revision:item.revision})).status,409);
 resolve('rejected');assert.equal(await observed,'rejected');assert(!(await call('/api/workbench/state')).attention.some((item)=>item.kind==='approval'));
});
await test('context reads recorded schemas and projected instructions, and labels unknown measurements',async()=>{
 history=[{seq:1,type:'request/header',data:{header:{config:{provider:'local',model:'spark'},tools:[{name:'inspect',description:'Inspect a file',parameters:{}}]}}},{seq:2,type:'request/context',data:{contextWindow:4096}},{seq:3,type:'assistant/message',data:{usage:{input:10,output:4,secret:'do not expose'}}}];
 const value=await call('/api/workbench/context?sessionId=session-1');assert.equal(value.tools[0].name,'inspect');assert.equal(value.components[0].preview,'Use project instructions.');assert.equal(value.totalCharacters,25);assert.equal(value.contextWindow,4096);assert.deepEqual(value.lastReportedUsage,{input:10,output:4});
 assert.equal((await call('/api/workbench/context?sessionId=foreign')).status,404);
 const cold=contextSnapshot({sessionId:'cold',inspection:{events:history}});assert.equal(cold.totalCharacters,null);assert(cold.unknowns.some((text)=>text.includes('cold')));
});
await test('source adapters retain explicit uncertainty and do not turn connector failures into approval actions',async()=>{
 let client;const code=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));vm.runInNewContext(code,{window:{__ModuleLoader__:{load:(definition)=>client = Object.assign(client ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 const value=client.normalizeSources({attention:[]},[{source:{id:'automations',panel:'automations'},data:{tasks:[{id:'task',name:'Check',runs:[{id:'run',status:'unverified',sessionId:'s'}]}]}},{source:{id:'connectors',panel:'settings'},data:{connectors:[{id:'c',name:'GitHub',enabled:true,status:{state:'error',error:'Reconnect'}}]}},{source:{id:'memory'},error:'not installed'}]);
 assert.equal(value.items.length,2);assert(value.items.some((item)=>item.kind==='unverified'));assert(value.items.every((item)=>item.canAcknowledge===false));assert.equal(value.availability[2].available,false);
});
await test('a turn cut by a restart is resumed once; finished, stopped, running and mission chats are left alone',async()=>{
 const start=(seq,turn)=>({seq,type:'turn/start',data:{turn}}),end=(seq,kind)=>({seq,type:'turn/end',data:{reason:{kind}}});
 assert.equal(cutTurn([start(1,1),end(2,'completed')]),null);assert.equal(cutTurn([start(1,1),end(2,'aborted')]),null);assert.equal(cutTurn([]),null);
 assert.equal(cutTurn([start(1,1),end(2,'completed'),start(3,2)]).turn,2);assert.equal(cutTurn([start(1,1),end(2,'interrupted')]).turn,1);assert.equal(cutTurn([start(1,1),end(2,'interrupted'),start(3,2),end(4,'completed')]),null);
 const logs={cut:[start(1,1)],done:[start(1,1),end(2,'completed')],busy:[start(1,1)],mission:[start(1,1)],old:[start(1,1)]};
 const row=(sessionId,more={})=>({sessionId,running:false,blank:false,updatedAt:Date.now(),projections:{values:{}},...more});
 const prompts=[];const make=()=>({connection:{fetch:{register:()=>{}}},on:()=>{},effect:()=>{},vertexMissions:{state:async()=>({runs:[{steps:[{sessionId:'mission'}]}]})},
  ...withSessionQuery({list:async()=>({items:[row('cut'),row('done'),row('busy',{running:true}),row('mission'),row('old',{updatedAt:Date.now()-3*60*60_000})]}),inspect:async(id)=>({events:logs[id]}),prompt:async(request)=>{prompts.push(request);}})});
 const file=join(root,'resume.json');
 apply(make(),{storePath:file,resumeDelayMs:0});await new Promise((resolve)=>setTimeout(resolve,150));
 assert.equal(prompts.length,1);assert.equal(prompts[0].sessionId,'cut');assert.equal(prompts[0].mode,'queue');assert.equal(prompts[0].content[0].text,RESUME_NOTE);
 apply(make(),{storePath:file,resumeDelayMs:0});await new Promise((resolve)=>setTimeout(resolve,150));
 assert.equal(prompts.length,1,'the same cut turn is not resumed twice');
 apply(make(),{storePath:join(root,'resume-off.json'),resumeDelayMs:0,resumeTurns:false});await new Promise((resolve)=>setTimeout(resolve,100));assert.equal(prompts.length,1);
 // The chat of an archived run belongs to its mission too.
 const archived=[];apply({...make(),vertexMissions:{state:async()=>({runs:[],archivedRuns:[{sessionId:'cut',steps:[]},{steps:[{sessionIds:['mission']}]}]})},sessionController:{...make().sessionController,list:async()=>({items:[row('cut'),row('mission')]}),prompt:async(request)=>{archived.push(request);}}},{storePath:join(root,'resume-archived.json'),resumeDelayMs:0});
 await new Promise((resolve)=>setTimeout(resolve,150));assert.equal(archived.length,0);
 // A note the chat never accepted is sent again at the next start, three times at most.
 let refuse=true;const tries=[];const flaky=()=>({...make(),sessionController:{...make().sessionController,list:async()=>({items:[row('cut')]}),prompt:async(request)=>{tries.push(request);if(refuse)throw new Error('not admitted');}}});
 const retryFile=join(root,'resume-retry.json');const quiet=console.error;console.error=()=>{};
 try{
  for(let i=0;i<4;i++){apply(flaky(),{storePath:retryFile,resumeDelayMs:0});await new Promise((resolve)=>setTimeout(resolve,120));}
  assert.equal(tries.length,3,'three attempts, then the chat is left to the person');
  refuse=false;const okFile=join(root,'resume-retry-ok.json');refuse=true;apply(flaky(),{storePath:okFile,resumeDelayMs:0});await new Promise((resolve)=>setTimeout(resolve,120));
  refuse=false;apply(flaky(),{storePath:okFile,resumeDelayMs:0});await new Promise((resolve)=>setTimeout(resolve,120));
  apply(flaky(),{storePath:okFile,resumeDelayMs:0});await new Promise((resolve)=>setTimeout(resolve,120));
  assert.equal(tries.length,5,'accepted on the second start, and not sent a third time');
 }finally{console.error=quiet;}
});
await test('session templates are saved, edited, listed in the state and deleted',async()=>{
 const made=await call('/api/workbench/act',{action:'template.save',name:'Review',prompt:'Review the branch.',environmentId:'env-one'});assert.equal(made.status,200);
 const id=made.template.id;
 assert.equal((await call('/api/workbench/act',{action:'template.save',id,name:'Review a branch',prompt:'Review the branch.'})).template.id,id);
 const listed=(await call('/api/workbench/state')).templates;assert.equal(listed.length,1);assert.equal(listed[0].name,'Review a branch');assert.equal(listed[0].environmentId,'');
 assert.equal((await call('/api/workbench/act',{action:'template.save',name:'',prompt:'x'})).status,400);
 assert.equal((await call('/api/workbench/act',{action:'template.save',id:'missing',name:'a',prompt:'x'})).status,404);
 assert.equal((await call('/api/workbench/act',{action:'template.delete',id})).status,200);
 assert.equal((await call('/api/workbench/act',{action:'template.delete',id})).status,404);
 assert.equal((await call('/api/workbench/state')).templates.length,0);
});
await test('the Today page counts what waits and runs, and says what the Sparks serve',async()=>{
 let client;const code=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));vm.runInNewContext(code,{window:{__ModuleLoader__:{load:(definition)=>client = Object.assign(client ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 const data={items:[{id:'a'},{id:'b'}],sessions:[{id:'s1',title:'Fix it',running:true},{id:'s2',title:'Idle',running:false}],raw:{missions:{runs:[{id:'r',name:'Upgrade',status:'running',steps:[{status:'verified'},{status:'pending'},{status:'pending'}]},{id:'q',name:'Old',status:'verified',steps:[]}]},compute:{scheduler:{serving:[{name:'gpu-2',model:'Nemotron 3.5',loading:null}]}}}};
 const view=client.todayView(data,{changes:[{date:'2026-11-10',title:'Search',items:['one','two']}]});
 assert.equal(view.items.length,2);assert.equal(view.running.map((row)=>row.title+'|'+row.note).join(';'),'Fix it|Chat;Upgrade|Mission · step 2 of 3');
 assert.equal(view.model.value,'Nemotron 3.5 · ready');assert.equal(view.update.note,'2 changes');
 data.raw.compute.scheduler.serving[0].loading={label:'Qwen',progress:41.6};assert.equal(client.todayView(data,null).model.value,'Qwen · loading 42%');
 const empty=client.todayView(null,null);assert.equal(empty.model.value,'Not reported');assert.equal(empty.update.value,'Unknown');assert.equal(empty.running.length,0);
});
await test('a chat lists its own missions, runs, knowledge and artifacts, and nothing of other chats',async()=>{
 let client;const code=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));vm.runInNewContext(code,{window:{__ModuleLoader__:{load:(definition)=>client = Object.assign(client ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 const missions={missions:[{id:'m1',title:'Ship it',status:'in_progress',sessionIds:['s']},{id:'m2',title:'Other',status:'planned',sessionIds:['x']}],runs:[{id:'r1',name:'Ship it',missionId:'m1',status:'running',steps:[{sessionId:'s'}]},{id:'r2',name:'Nightly',missionId:null,status:'waiting',steps:[{sessionIds:['s']}]},{id:'r3',name:'Elsewhere',steps:[{sessionId:'x'}]}]};
 const links=client.sessionLinks('s',missions,{context:{projectId:'p',memoryIds:['a','b']}},{artifacts:[{sessionId:'s'},{sessionId:'x'}]});
 assert.equal(links.map((link)=>`${link.label}:${link.text}`).join('|'),'Mission:Ship it|Workflow run:Nightly|Knowledge:2 notes given to the last turn|Artifacts:1 captured here');
 assert.equal(links[0].note,'in progress');assert.equal(client.sessionLinks('s',null,null,null).length,0);
});
await test('a chat becomes a text someone outside can read: the person and the last answer of each turn, no credential',()=>{
 const say=(type,text,kind)=>({type,data:{content:[{type:'text',text}],...(kind?{source:{kind}}:{})}});
 const events=[say('user/message','Fix the login bug','user'),say('assistant/message','Looking.'),say('assistant/message','Fixed. The key was API_TOKEN=abcdefg123456'),say('user/message','An injected note','system'),say('user/message','Thanks','user'),say('assistant/message','Welcome.')];
 const text=shareText({events});
 assert.equal(text,'## Asked\n\nFix the login bug\n\n## Answered\n\nFixed. The key was API_TOKEN=[removed]\n\n## Asked\n\nThanks\n\n## Answered\n\nWelcome.');
 assert.equal(shareText({events:[]}),'');
 const long=shareText({events:[say('user/message','a'.repeat(300),'user'),say('assistant/message','b'.repeat(300))],max:200});
 assert.match(long,/^\[The earlier part of this chat is left out\.\]/);assert.ok(long.length<260);
});
await test('an outside caller is told where a chat stands: running, how it ended, what it asks, its last answer',()=>{
 const say=(type,text,kind)=>({type,data:{content:[{type:'text',text}],...(kind?{source:{kind}}:{})}});
 const row={sessionId:'s-1',running:false,updatedAt:Date.parse('2026-11-10T12:00:00Z'),projections:{values:{title:'Suite',userQuestions:{active:[{callId:'c',questions:[{question:'Which branch?'}]}]}}}};
 const events=[say('user/message','Run the suite','user'),say('assistant/message','Running.'),say('assistant/message','All 40 pass.'),{type:'turn/end',seq:9,data:{reason:{kind:'completed'}}}];
 const view=remoteView({row,events});
 assert.deepEqual(view,{sessionId:'s-1',title:'Suite',running:false,updatedAt:'2026-11-10T12:00:00.000Z',state:'finished',questions:['Which branch?'],lastRequest:'Run the suite',lastAnswer:'All 40 pass.'});
 assert.equal(remoteView({row:{...row,running:true},events}).state,'running');
 assert.equal(remoteView({row,events:[]}).state,'not started');
 const failed=remoteView({row,events:[...events,{type:'turn/end',seq:12,data:{reason:{kind:'error',error:{message:'Bad key API_TOKEN=abcdefg123456'}}}}]});
 assert.equal(failed.state,'stopped (error)');assert.equal(failed.error,'Bad key API_TOKEN=[removed]');
 assert.match(remoteView({row,events:[say('assistant/message','x'.repeat(300))],max:100}).lastAnswer,/\[cut\]$/);
});
await test('a chat is handed off to a new one, its sub-agents are listed and stopped, and what waits is listed cheaply',async()=>{
 const say=(type,text,kind)=>({type,data:{content:[{type:'text',text}],...(kind?{source:{kind}}:{})}});
 const events=[say('user/message','Fix the login bug','user'),say('assistant/message','Looking.'),say('user/message','An injected note','system'),say('user/message','Also add a test','user'),say('assistant/message','Fixed in auth.js, the test is not written yet.')];
 const text=handoffText({title:'Login bug',sessionId:'s-1',events});
 assert.match(text,/"Login bug" \(s-1\)/);assert.match(text,/1\. Fix the login bug\n2\. Also add a test/);assert.doesNotMatch(text,/injected note/);assert.match(text,/the test is not written yet/);assert.doesNotMatch(text,/Looking\./);
 assert.match(handoffText({title:'t',sessionId:'s',events:[say('user/message','x'.repeat(4000),'user')]}),/\[cut\]/);assert.match(handoffText({title:'t',sessionId:'s',events:[]}),/had not answered yet/);
 const row=(sessionId,more={})=>({sessionId,running:false,blank:false,updatedAt:Date.now(),projections:{values:{title:sessionId,userQuestions:{active:[]}}},...more});
 const made=[],cancelled=[],inspected=[],paths=new Map();
 const rows=[row('parent',{cwd:'/work/app',projections:{values:{title:'Login bug',userQuestions:{active:[{callId:'q1',questions:[{question:'Which branch?'}]}]}}}}),row('kid',{parentSessionId:'parent',running:true}),row('grandkid',{parentSessionId:'kid'}),row('other'),row('stranger',{parentSessionId:'other',running:true}),row('empty',{blank:true})];
 apply({connection:{fetch:{register:(route)=>paths.set(route.path,route)}},on:()=>{},effect:()=>{},...withSessionQuery({list:async()=>({items:rows}),inspect:async(id)=>{inspected.push(id);return {events};},create:async(request)=>{made.push(request);return {sessionId:'new-1'};},cancel:async(request)=>{cancelled.push(request);},prompt:async()=>{}})},{storePath:join(root,'handoff.json'),resumeTurns:false});
 const ask=async(path,body)=>{const url=new URL(path,'http://localhost');const response=await paths.get(url.pathname).fetch(new Request(url,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined}));return {status:response.status,...await response.json()};};
 const handed=await ask('/api/workbench/act',{action:'handoff',sessionId:'parent'});
 assert.equal(handed.status,200);assert.equal(handed.title,'Login bug');assert.match(handed.text,/Fix the login bug/);assert.equal(made.length,0,'the page opens the new chat, not the server');
 assert.equal((await ask('/api/workbench/act',{action:'handoff',sessionId:'empty'})).status,400);assert.equal((await ask('/api/workbench/act',{action:'handoff',sessionId:'nope'})).status,404);
 const family=(await ask('/api/workbench/children?sessionId=parent')).children;
 assert.equal(family.map((child)=>child.id+':'+child.depth+':'+child.running).join(','),'kid:1:true,grandkid:2:false');
 assert.equal((await ask('/api/workbench/act',{action:'child.stop',sessionId:'stranger',parentId:'parent'})).status,404);assert.equal(cancelled.length,0);
 assert.equal((await ask('/api/workbench/act',{action:'child.stop',sessionId:'kid',parentId:'parent'})).stopped,'kid');assert.equal(cancelled[0].sessionId,'kid');
 const before=inspected.length;const waiting=(await ask('/api/workbench/pending')).pending;
 assert.equal(waiting.length,1);assert.equal(waiting[0].kind,'question');assert.equal(waiting[0].sessionId,'parent');assert.equal(waiting[0].message,'Which branch?');assert.equal(inspected.length,before,'no history is read');
 let client;const code=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));vm.runInNewContext(code,{window:{__ModuleLoader__:{load:(definition)=>client = Object.assign(client ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 const first=client.pendingChange(new Set(),[{id:'a'}],true);assert.equal(first.fresh.length,0,'what already waited when the page opened is not announced');assert.equal(first.title('Vertex'),'(1) Vertex');
 const next=client.pendingChange(first.ids,[{id:'a'},{id:'b'}],false);assert.equal(next.fresh.map((item)=>item.id).join(','),'b');assert.equal(next.title('(1) Vertex'),'(2) Vertex');
 assert.equal(client.pendingChange(next.ids,[],false).title('(2) Vertex'),'Vertex');
 // An open tab follows the same choices as a push: kinds that are off, and quiet hours.
 const fresh=[{id:'a',kind:'approval'},{id:'q',kind:'question'}];
 assert.equal(client.tabNotices(fresh,null).length,2,'choices that cannot be read hold nothing back');
 assert.deepEqual(client.tabNotices(fresh,{events:{approval:false,question:true}}).map((item)=>item.id),['q']);
 assert.equal(client.tabNotices(fresh,{events:{},quietNow:true}).length,0);
 // A read that fails after one that worked keeps the choices of the one that worked.
 const choices=client.keptChoices(),noon=Date.parse('2026-11-10T12:00:00Z'),night=Date.parse('2026-11-10T23:30:00Z');
 assert.equal(choices(null,noon),null,'with no choices ever read, nothing is held back');
 assert.equal(client.tabNotices(fresh,choices(null,noon)).length,2);
 const read={events:{approval:false,question:true},quiet:{enabled:true,start:'22:00',end:'07:00',timeZone:'UTC'},quietNow:false};
 assert.deepEqual(client.tabNotices(fresh,choices(read,noon)).map((item)=>item.id),['q']);
 assert.deepEqual(client.tabNotices(fresh,choices(null,noon)).map((item)=>item.id),['q'],'a kind that was off stays off');
 assert.equal(client.tabNotices(fresh,choices(null,night)).length,0,'quiet hours that began since the last read are kept');
 assert.equal(client.tabNotices(fresh,choices({error:'Sign in.'},night)).length,0,'an answer that is not the choices counts as a failed read');
 assert.equal(client.tabNotices(fresh,choices({events:{},quiet:{enabled:false},quietNow:false},night)).length,2,'a read that works again wins');
 assert.equal(client.quietAt({enabled:true,start:'22:00',end:'07:00',timeZone:'Europe/Paris'},Date.parse('2026-11-10T21:30:00Z')),true);
 assert.equal(client.quietAt({enabled:true,start:'09:00',end:'17:00',timeZone:'Europe/Paris'},Date.parse('2026-11-10T16:30:00Z')),false);
 assert.equal(client.quietAt({enabled:true,start:'22:00',end:'07:00',timeZone:'Nowhere/None'},noon),null);
 const stale=client.keptChoices();stale({events:{},quiet:{enabled:true,start:'22:00',end:'07:00',timeZone:'Nowhere/None'},quietNow:true},noon);
 assert.equal(stale(null,noon).quietNow,true,'when the hours cannot be worked out here, the last answer stands');
 // Quiet for a while (the gate's `pauseMs`: how long it still lasts): held like quiet hours, and counted on this page's own clock when a read fails.
 const paused=client.keptChoices(),asked={events:{},quiet:{enabled:false},quietNow:true,pauseMs:3600000};
 assert.equal(client.tabNotices(fresh,paused(asked,noon)).length,0,'quiet for a while holds the notices of the tab');
 assert.equal(client.reminderNotices([{id:'r'}],paused(asked,noon)).length,0);
 assert.deepEqual([paused(null,noon+3500000).quietNow,paused(null,noon+3500000).pauseMs],[true,100000],'a failed read inside the hour keeps the quiet');
 assert.deepEqual([paused(null,noon+3600000).quietNow,paused(null,noon+3600000).pauseMs],[false,0],'and it is over by itself');
 assert.equal(paused({events:{},quiet:{enabled:false},quietNow:false,pauseMs:0},noon+60000).quietNow,false);
 assert.equal(paused(null,noon+120000).quietNow,false,'resumed: a failed read after it does not bring the quiet back');
 // A device that slept: the hour is counted on the wall clock, so it is over when the page wakes up. A time left that is no number keeps no quiet.
 const slept=client.keptChoices();slept(asked,noon);
 assert.deepEqual([slept(null,noon+8*3600000).quietNow,slept(null,noon+8*3600000).pauseMs],[false,0]);
 for(const pauseMs of ['soon',NaN,-5,null,undefined,{}]){const odd=client.keptChoices();odd({events:{},quiet:{enabled:false},quietNow:false,pauseMs},noon);assert.deepEqual([odd(null,noon+1000).quietNow,odd(null,noon+1000).pauseMs],[false,0]);}
 // Quiet hours go on after quiet for a while ended: a failed read then still holds.
 const both=client.keptChoices();both({events:{},quiet:{enabled:true,start:'22:00',end:'07:00',timeZone:'UTC'},quietNow:true,pauseMs:1800000},night);
 assert.deepEqual([both(null,night+3600000).quietNow,both(null,night+3600000).pauseMs],[true,0]);
});
await test('Start a fix queues the instruction in the person\'s own chat, and nowhere else',async()=>{
 const before=messages.length;
 const sent=await call('/api/workbench/act',{action:'fix',sessionId:'session-1',text:'The check test failed. Fix it.'});
 assert.equal(sent.status,200);assert.equal(sent.sent,'session-1');
 assert.equal(messages.length,before+1);assert.equal(messages.at(-1).sessionId,'session-1');assert.equal(messages.at(-1).mode,'queue');assert.deepEqual(messages.at(-1).content,[{type:'text',text:'The check test failed. Fix it.'}]);
 assert.equal((await call('/api/workbench/act',{action:'fix',sessionId:'someone-else',text:'x'})).status,404);
 assert.equal((await call('/api/workbench/act',{action:'fix',sessionId:'session-1',text:''})).status,400);
 assert.equal(messages.length,before+1);
 const state=await call('/api/workbench/state');assert(state.sources.some((source)=>source.id==='pulls'));assert(state.sources.some((source)=>source.id==='harness'));
});
await test('the shortcuts list holds the harness keys and what dsh registers now',async()=>{
 let client;const code=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));vm.runInNewContext(code,{window:{__ModuleLoader__:{load:(definition)=>client = Object.assign(client ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 const plain=(value)=>JSON.parse(JSON.stringify(value));
 const alone=plain(client.shortcutGroups(null,true));
 assert.deepEqual(alone.map((group)=>group.title),['Harness','In the search','Browser panel, in a comment']);
 assert.deepEqual(alone[0].rows,[{keys:['⌘','K'],label:'Search chats, panels and actions'},{keys:['?'],label:'Show the keyboard shortcuts'}]);
 assert.deepEqual(plain(client.shortcutGroups(null,false))[0].rows[0].keys,['Ctrl','K']);
 const service={catalog:{getSnapshot:()=>[{id:'settings.open',label:'Open settings',keys:['Ctrl','+',',']},{id:'unbound',label:'No key',keys:[]},{id:'no.label',keys:['F2']},null]},
  fixedCatalog:{getSnapshot:()=>[{id:'send',label:'Send',keys:['Enter'],group:'input'},{id:'quit',label:'Stop',keys:['Esc'],group:'application'},{id:'other',label:'Other',keys:['X'],group:'unknown'}]}};
 const live=plain(client.shortcutGroups(service,false));
 assert.deepEqual(live.slice(3),[{title:'App',note:'You can change these in Settings, Shortcuts.',rows:[{keys:['Ctrl','+',','],label:'Open settings'},{keys:['F2'],label:'no.label'}]},{title:'App, fixed keys',rows:[{keys:['Esc'],label:'Stop'}]},{title:'Composer',rows:[{keys:['Enter'],label:'Send'}]}]);
 // A registry that fails leaves the harness keys.
 assert.equal(client.shortcutGroups({catalog:{getSnapshot(){throw new Error('gone');}},fixedCatalog:{getSnapshot:()=>'nonsense'}},true).length,3);
});
await test('atomic store does not discard corrupt state or lose concurrent mutations',async()=>{
 const store=createStore(join(root,'parallel.json'),()=>({count:0}));await Promise.all(Array.from({length:15},()=>store.change((data)=>data.count++)));assert.equal((await store.read()).count,15);
});
await rm(root,{recursive:true,force:true});

test('the feed the gate reads for notifications holds titles and states only', () => {
  const row = (sessionId, extra = {}) => ({sessionId, running: true, projections: {values: {title: `Chat ${sessionId}`}}, cwd: '/home/ada/secret-repo', ...extra});
  const feed = feedView({
    pending: [{id: 'approval:a:1', kind: 'approval', sessionId: 'a', title: 'Approval needed: bash', message: 'npm publish'}],
    rows: [row('a'), row('b', {running: false}), row('c', {parentSessionId: 'a'}), row('d', {origin: 'subagent'})],
    runs: [{id: 'r1', name: 'Nightly', status: 'running', steps: [{prompt: 'do the thing', sessionId: 'x'}]}, {id: 'r2', status: 'failed'}],
  });
  assert.deepEqual(feed.running, [{id: 'a', title: 'Chat a'}]);
  assert.deepEqual(feed.night, []);
  assert.deepEqual(feedView({attention: [{id: 'night:r1', kind: 'night', title: 'Night queue: 1 run', message: '1 verified', runId: null}, {id: 'x', kind: 'failed', title: 'Other'}]}).night, [{id: 'night:r1', title: 'Night queue: 1 run', message: '1 verified'}]);
  assert.deepEqual(feed.runs, [{id: 'r1', name: 'Nightly', status: 'running'}, {id: 'r2', name: 'Mission run', status: 'failed'}]);
  // The dates the gate needs to tell a run that started and ended within one reading.
  const dated = feedView({at: '2026-11-10T10:00:20.000Z', runs: [{id: 'r3', name: 'Quick', status: 'failed', createdAt: '2026-11-10T10:00:05.000Z', finishedAt: '2026-11-10T10:00:09.000Z'}, {id: 'r4', status: 'running', createdAt: 'soon', finishedAt: 7}]});
  assert.equal(dated.at, '2026-11-10T10:00:20.000Z');
  assert.deepEqual(dated.runs, [{id: 'r3', name: 'Quick', status: 'failed', createdAt: '2026-11-10T10:00:05.000Z', endedAt: '2026-11-10T10:00:09.000Z'}, {id: 'r4', name: 'Mission run', status: 'running'}]);
  assert.ok(Number.isFinite(Date.parse(feed.at)));
  // Which wait for Go is open, so that the gate tells a second wait of the same run, and whether a run ended because nobody answered.
  const waits = feedView({runs: [
    {id: 'w1', name: 'Release', status: 'waiting', wait: {stepId: 'publish', askedAt: '2026-11-11T10:00:12.000Z', until: null}, steps: [{id: 'prepare', title: 'Prepare'}, {id: 'publish', title: 'Publish with TOKEN=abc123def456ghi', prompt: 'secret instructions'}]},
    {id: 'w2', status: 'waiting', steps: [{id: 'a', go: {answer: 'go'}}]},
    {id: 'w3', status: 'cancelled', steps: [{id: 'a', go: {answer: 'expired'}}]},
    {id: 'w4', status: 'cancelled', steps: [{id: 'a', go: {answer: 'stop'}}]},
    {id: 'w5', status: 'waiting', wait: {stepId: 'odd step\n<b>', askedAt: 'x'.repeat(400)}, steps: []},
  ]}).runs;
  assert.equal(waits[0].waitId, 'publish@2026-11-11T10:00:12.000Z'); assert.match(waits[0].waitTitle, /^Publish with /); assert.doesNotMatch(JSON.stringify(waits), /abc123def456ghi|secret instructions/);
  assert.deepEqual(waits.slice(1, 4), [{id: 'w2', name: 'Mission run', status: 'waiting'}, {id: 'w3', name: 'Mission run', status: 'cancelled', expired: true}, {id: 'w4', name: 'Mission run', status: 'cancelled'}]);
  assert.match(waits[4].waitId, /^[\w.:@-]{1,160}$/);
  assert.equal(feed.pending.length, 1);
  assert.ok(!JSON.stringify(feed).includes('secret-repo') && !JSON.stringify(feed).includes('do the thing'));
  // A quiet run (a module started it for its own use) is told to nobody.
  assert.deepEqual(feedView({runs: [{id: 'q1', name: 'Foundry: spec', status: 'failed', quiet: true}, {id: 'q2', name: 'Mine', status: 'failed'}, {id: 'q3', status: 'running', quiet: 'yes'}]}).runs.map((run) => run.id), ['q2']);
});
await test('dictation picks a format the browser records, writes at the cursor and explains a refusal',async()=>{
 let client;const code=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));vm.runInNewContext(code,{window:{__ModuleLoader__:{load:(definition)=>client = Object.assign(client ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 const only=(...types)=>({isTypeSupported:(type)=>types.includes(type)});
 assert.equal(client.recorderType(only('audio/webm;codecs=opus','audio/webm')),'audio/webm;codecs=opus');
 assert.equal(client.recorderType(only('audio/mp4')),'audio/mp4');
 assert.equal(client.recorderType(only()),'');
 assert.equal(client.recorderType({isTypeSupported:()=>{throw new Error('old browser');}}),'');
 assert.equal(client.insertAt('Fix the bug today','in the gate',[11,11]),'Fix the bug in the gate today');
 assert.equal(client.insertAt('Fix the old bug','new',[8,11]),'Fix the new bug');
 assert.equal(client.insertAt('','Hello there',[0,0]),'Hello there');
 assert.equal(client.insertAt('First.  ','Second.',null),'First. Second.');
 assert.equal(client.insertAt('short','more',[90,95]),'short more');
 assert.match(client.micError({name:'NotAllowedError'}),/not allowed for this page\. Allow it/);
 assert.match(client.micError({name:'NotFoundError'}),/No microphone/);
 assert.equal(client.micError(new Error('This browser cannot record here.')),'This browser cannot record here.');
 assert.equal(client.clock(0),'0:00');assert.equal(client.clock(75.4),'1:15');
});
await test('a chat is pinned and tagged in the person\'s store, and Today lists it first',async()=>{
 const before=messages.length;
 assert.equal((await call('/api/workbench/act',{action:'chat.pin',sessionId:'session-1'})).pinned,true);
 assert.deepEqual((await call('/api/workbench/act',{action:'chat.tags',sessionId:'session-1',tags:['Work','#To review']})).tags,['work','to-review']);
 assert.equal((await call('/api/workbench/act',{action:'chat.pin',sessionId:'someone-else'})).status,404);
 assert.equal((await call('/api/workbench/act',{action:'chat.tags',sessionId:'session-1',tags:['<img>']})).status,400);
 assert.equal((await call('/api/workbench/act',{action:'chat.tags',sessionId:'session-1',tags:'work'})).status,400);
 const view=await call('/api/workbench/chats');
 assert.deepEqual(view.chats.map((chat)=>[chat.id,chat.title,chat.pinned,chat.tags]),[['session-1','Existing task',true,['work','to-review']]]);
 assert.deepEqual(view.tags,[{name:'to-review',count:1},{name:'work',count:1}]);
 // The marks are in the workbench store, mode 0600; nothing was sent to a chat.
 const saved=JSON.parse(await readFile(join(root,'state.json'),'utf8'));assert.deepEqual(saved.marks.tags,{'session-1':['work','to-review']});assert.ok(saved.marks.pins['session-1']);
 assert.equal((await stat(join(root,'state.json'))).mode&0o777,0o600);assert.equal(messages.length,before);
 const found=await call('/api/workbench/search?q='+encodeURIComponent('tag:work'));assert.deepEqual(found.results.map((hit)=>[hit.sessionId,hit.where]),[['session-1','tag']]);
 assert.deepEqual((await call('/api/workbench/search?q='+encodeURIComponent('tag:other'))).results,[]);
 assert.equal((await call('/api/workbench/act',{action:'chat.unpin',sessionId:'session-1'})).pinned,false);
 assert.deepEqual((await call('/api/workbench/act',{action:'chat.tags',sessionId:'session-1',tags:[]})).tags,[]);
 assert.deepEqual((await call('/api/workbench/chats')).tags,[]);
});
await test('a body that is not a JSON object is refused with a plain message, on every route that reads one',async()=>{
 const send=async(path,raw)=>{const response=await routes.get(path).fetch(new Request(new URL(path,'http://localhost'),{method:'POST',headers:{'content-type':'application/json'},body:raw}));return {status:response.status,...await response.json()};};
 for(const path of ['/api/workbench/act','/api/workbench/capture','/api/workbench/processes','/api/workbench/remote'])for(const raw of ['null','[]','3','"act"','true']){
  const answer=await send(path,raw);assert.equal(answer.status,400,`${path} ${raw}`);assert.equal(answer.error,'Send a JSON object.');
 }
 assert.deepEqual(await send('/api/workbench/act','{'),{status:400,error:'Invalid JSON.'});
 assert.equal((await send('/api/workbench/act','{}')).status,400);
});
await test('a template with blanks lists them and is filled on request',async()=>{
 const made=await call('/api/workbench/act',{action:'template.save',name:'Review',prompt:'Review {{repo}} on {{branch|main}}.'});
 const plain=await call('/api/workbench/act',{action:'template.save',name:'Plain',prompt:'No blank.'});
 const listed=(await call('/api/workbench/state')).templates;
 assert.deepEqual(listed.map((item)=>[item.name,item.blanks]),[['Plain',[]],['Review',[{name:'repo',default:null},{name:'branch',default:'main'}]]]);
 assert.equal((await call('/api/workbench/act',{action:'template.fill',id:made.template.id,values:{repo:'vertex'}})).text,'Review vertex on main.');
 const missing=await call('/api/workbench/act',{action:'template.fill',id:made.template.id,values:{}});assert.equal(missing.status,400);assert.equal(missing.error,'Fill in "repo".');
 assert.equal((await call('/api/workbench/act',{action:'template.fill',id:'missing',values:{}})).status,404);
 assert.equal((await call('/api/workbench/act',{action:'template.fill',id:plain.template.id})).text,'No blank.');
 // More than 12 blanks: the first 12 are asked, and the others are named as left as written.
 const big=await call('/api/workbench/act',{action:'template.save',name:'Wide',prompt:Array.from({length:14},(_,i)=>`{{b${i}|d}}`).join(' ')});
 const wide=(await call('/api/workbench/state')).templates.find((item)=>item.name==='Wide');
 assert.equal(wide.blanks.length,12);assert.deepEqual(wide.left,['b12','b13']);
 const filled=await call('/api/workbench/act',{action:'template.fill',id:big.template.id,values:{}});
 assert.ok(filled.text.endsWith('d {{b12|d}} {{b13|d}}'));assert.deepEqual(filled.left,['b12','b13']);
 assert.deepEqual((await call('/api/workbench/act',{action:'template.fill',id:made.template.id,values:{repo:'vertex'}})).left,[]);
 let page;vm.runInNewContext(((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8'))),{window:{__ModuleLoader__:{load:(definition)=>page = Object.assign(page ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 assert.equal(page.leftNote([]),'');
 assert.equal(page.leftNote(['b12']),'A template asks for 12 blanks at most. This one stays in the text as written: {{b12}}.');
 assert.equal(page.leftNote(Array.from({length:10},(_,i)=>'n'+i)),'A template asks for 12 blanks at most. These stay in the text as written: {{n0}}, {{n1}}, {{n2}}, {{n3}}, {{n4}}, {{n5}}, {{n6}}, {{n7}} and 2 more.');
 await call('/api/workbench/act',{action:'template.delete',id:big.template.id});
 // The blanks are worked out when read, not stored with the template.
 assert.equal('blanks' in JSON.parse(await readFile(join(root,'state.json'),'utf8')).templates[0],false);
 for(const item of [made,plain])await call('/api/workbench/act',{action:'template.delete',id:item.template.id});
});
await test('the journal route lists the day of a finished turn, with titles and states only',async()=>{
 const saved=history;const when=Date.now()-60_000;
 history=[{seq:1,type:'user/message',time:when,data:{source:{kind:'user'},content:[{type:'text',text:'WORDS THAT STAY PRIVATE'}]}},{seq:2,type:'turn/end',time:when,data:{reason:{kind:'completed'}}}];
 ctx.vertexMissions={state:async()=>({runs:[{id:'run-1',name:'Nightly check',status:'failed',steps:[{}],finishedAt:new Date(when).toISOString()}],archivedRuns:[]})};
 try{
  const journal=await call('/api/workbench/journal?offset=0');assert.equal(journal.status,200);
  const day=journal.days.find((entry)=>entry.date===new Date(when).toISOString().slice(0,10));assert(day);
  assert.deepEqual(day.chats.map((chat)=>[chat.id,chat.title,chat.state]),[['session-1','Existing task','finished']]);
  assert.deepEqual(day.runs.map((run)=>[run.name,run.state]),[['Nightly check','failed']]);
  assert.match(day.markdown,/Chats:\n- Existing task: finished\n\nMission runs:\n- Nightly check: failed \(1 step\)\n$/);
  assert.equal(journal.weeks.length>=1,true);assert.doesNotMatch(JSON.stringify(journal),/STAY PRIVATE/);
  assert.equal((await call('/api/workbench/journal?offset=nonsense')).status,200);
 }finally{history=saved;delete ctx.vertexMissions;}
});
await test('Today narrows the chats by tag, and tags are typed as plain words',async()=>{
 let client;const code=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));vm.runInNewContext(code,{window:{__ModuleLoader__:{load:(definition)=>client = Object.assign(client ?? {}, definition.factory(()=>({createElement:()=>null})))}}});
 const chats=[{id:'p',pinned:true,tags:['work']},{id:'a',pinned:false,tags:['work','home']},{id:'b',pinned:false,tags:[]},{id:'c',pinned:false,tags:['home']}];
 const ids=(view)=>[view.pinned.map((chat)=>chat.id).join(),view.others.map((chat)=>chat.id).join(),view.hidden];
 assert.deepEqual(ids(client.markedView(chats,'',0)),['p','',3]);
 assert.deepEqual(ids(client.markedView(chats,'',2)),['p','a,b',1]);
 assert.deepEqual(ids(client.markedView(chats,'home',0)),['','a,c',0]);
 assert.deepEqual(ids(client.markedView(chats,'work',0)),['p','a',0]);
 assert.deepEqual(ids(client.markedView(null,'',0)),['','',0]);
 assert.deepEqual([...client.tagWords(' #Work, to-review  work\nHome ')],['work','to-review','home']);assert.deepEqual([...client.tagWords('')],[]);
 assert.equal(client.weekLabel({from:'2026-11-09',to:'2026-11-15'},'2026-11-11'),'this week');assert.match(client.weekLabel({from:'2026-11-02',to:'2026-11-08'},'2026-11-11'),/^the week of .*2/);
});
