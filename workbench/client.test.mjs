/** Real Chromium smoke test. DSH_TEST_MODULES points at test-only React,
 * react-dom, esbuild and playwright modules. No production dependency changes. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {apply} from './index.js';
import {createRoomsGate} from '../gate/rooms.mjs';
import {createSharesGate} from '../gate/shares.mjs';
import { withSessionQuery } from '../tests/fake-session-query.mjs';
const modules=process.env.DSH_TEST_MODULES || '/workspace/vertex-dev/node_modules';
const require=createRequire(join(modules,'test.js'));
const {build}=require('esbuild'),{chromium}=require('playwright');
const root=await mkdtemp(join(tmpdir(),'vertex-workbench-browser-'));
const routes=new Map(),prompts=[],uploads=[];
const events=[{seq:1,type:'request/header',data:{header:{config:{provider:'local',model:'spark'},tools:[{name:'inspect_file',description:'Read a file',parameters:{}}]}}},{seq:2,type:'user/message',time:Date.UTC(2026,10,3),data:{source:{kind:'user'},content:[{type:'text',text:'Where is the <img src=x onerror="window.pwned=1"> walrus report?'}]}},{seq:3,type:'assistant/message',time:Date.UTC(2026,10,4),data:{message:{content:[{type:'text',text:'The walrus report is in <b>docs/report.md</b>, second section.'}]}}},{seq:4,type:'turn/end',time:Date.now(),data:{reason:{kind:'error',error:{message:'A check failed.'}}}}];
const sessions=[{sessionId:'session-one',running:false,blank:false,updatedAt:Date.now(),projections:{values:{title:'Existing investigation'}}}];
const ctx={connection:{fetch:{register:(route)=>routes.set(route.path,route)}},on:()=>{},effect:()=>{},
 ...withSessionQuery({list:async()=>({items:sessions}),inspect:async()=>({events}),create:async(request)=>{sessions.push({sessionId:request.sessionId,running:true,blank:false,updatedAt:Date.now(),projections:{values:{title:'Captured task'}}});return {sessionId:request.sessionId};},rename:async()=>{},prompt:async(request)=>prompts.push(request)}),
 workspaceRegistry:{list:()=>[{id:'project-one',title:'Vertex project',path:root}],get:(id)=>id==='project-one'?{id}:null},
 sessions:{get:()=>({deriveMessages:()=>[{role:'system',source:{kind:'system-prompt'},content:[{type:'text',text:'Verify the requested result.'}]}]})},
 fileUploads:{uploadStream:async(request)=>{for await(const bytes of request.data)uploads.push(bytes.length);return {receiptId:'receipt-one'};}}
};
apply(ctx,{storePath:join(root,'workbench.json')});
const rooms=createRoomsGate({storagePath:join(root,'rooms.json'),users:()=>[{id:1,login:'alice'},{id:2,login:'bob'}]});
const shares=createSharesGate({storagePath:join(root,'shares.json')});
const client=((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));
const bundle=(await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';window.__ModuleLoader__={load(def){def.factory(name=>{if(name==='react')return React;throw Error(name)}).apply({slots:{inject(name,fn){return fn()},register(slot,Component){if(slot.name==='main')createRoot(document.getElementById('root')).render(React.createElement(Component,slot.inject()));if(slot.id==='workbench-export-markdown')createRoot(document.getElementById('menu')).render(React.createElement(Component,{sessionId:'session-one',useMenuOpenState:()=>[true,(open)=>{window.menuOpen=open}]}));if(slot.id==='workbench-session-templates')createRoot(document.getElementById('dock')).render(React.createElement(Component,{sessionId:'blank-chat',useSessions:(pick)=>pick({byId:{}})}));return()=>{}}},conversation:{input:{for:()=>({setDraft(text){window.composerDraft=text},focus(){}})}},sessions:{scope:(id)=>id},uiWorkspace:{openSession(id){window.openedSession=id}},layout:{selectPanel(id){window.selectedPanel=id}},shortcuts:{catalog:{getSnapshot:()=>[{id:'settings.open',label:'Open settings',keys:['Ctrl','+',',']},{id:'unbound',label:'Not bound',keys:[]}]},fixedCatalog:{getSnapshot:()=>[{id:'send',label:'Send the message',keys:['Enter'],group:'input'}]}}})}};\n${client}`,resolveDir:root},bundle:true,write:false,format:'iife',nodePaths:[modules],define:{'process.env.NODE_ENV':'"production"'}})).outputFiles[0].text;
let origin;const voice={on:false,heard:[]};let week={};
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--dsw-alias-label-primary:#202124;--dsw-alias-bg-base:#fff;--dsw-alias-label-secondary:#6b7280;--dsw-alias-border-l2:#ddd;--dsw-alias-bg-layer-1:#f8f9fa}body{margin:0}#root{height:100vh}</style><div id="root"></div><div id="menu" role="menu"></div><div id="dock"></div><div id="composer" contenteditable="true" role="textbox" aria-label="Composer" style="min-height:20px"></div><script src="/client.js"></script>');return;}
  if(req.url==='/client.js'){res.setHeader('content-type','text/javascript');res.end(bundle);return;}
  if(await rooms.handle(req,res,{user:{id:1,login:'alice'},access:{service:false},origin}))return;
  if(await shares.handle(req,res,{user:{id:1,login:'alice'},access:{service:false},origin}))return;
  // The gate's voice door: off at first, then live with a fixed transcript.
  if(req.url==='/__harness/api/voice'){res.setHeader('content-type','application/json');res.end(JSON.stringify({stt:voice.on,tts:false}));return;}
  if(req.url==='/__harness/api/voice/transcribe'){let bytes=0;for await(const chunk of req)bytes+=chunk.length;voice.heard.push({type:req.headers['content-type'],seconds:req.headers['x-audio-seconds'],header:req.headers['x-harness'],bytes});res.setHeader('content-type','application/json');res.end(JSON.stringify({text:'words from the microphone'}));return;}
  const url=new URL(req.url,origin);const route=routes.get(url.pathname);
  if(route){const bytes=[];for await(const chunk of req)bytes.push(chunk);const request=new Request(url,{method:req.method,headers:req.headers,body:req.method==='POST'?Buffer.concat(bytes):undefined});const response=await route.fetch(request);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;}
  res.setHeader('content-type','application/json');
  if(url.pathname==='/__harness/api/week'){res.end(JSON.stringify(week));return;}
  if(url.pathname==='/api/missions/state')res.end(JSON.stringify({attention:[{id:'mission-check',kind:'failed',title:'Mission check failed',message:'Expected artifact is missing.',sessionId:'session-one',revision:1}]}));
  else if(url.pathname==='/api/mcp-connectors/connectors')res.end(JSON.stringify({connectors:[{id:'github',name:'GitHub',enabled:true,status:{state:'error',error:'Sign in again.'}}]}));
  else if(url.pathname.startsWith('/api/'))res.end(JSON.stringify({attention:[],tasks:[],items:[]}));
  else{res.statusCode=404;res.end('{}');}
 }catch(error){res.statusCode=500;res.end(JSON.stringify({error:error.message}));}
});
await new Promise((done)=>server.listen(0,'127.0.0.1',done));origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
try{
 const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[];page.on('pageerror',(error)=>errors.push(error.message));
 await page.goto(origin);await page.getByText('Mission check failed',{exact:true}).waitFor();await page.getByText('GitHub: error',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Capture',exact:true}).click();await page.getByLabel('Task title',{exact:true}).fill('Captured screenshot task');await page.getByLabel('Instructions',{exact:true}).fill('Inspect this capture and propose a change.');await page.getByLabel('Project workspace').selectOption('project-one');await page.getByLabel('Attach files').setInputFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('Captured notes')});
 await page.getByRole('button',{name:'Create session',exact:true}).click();await page.waitForFunction(()=>window.openedSession);assert.equal(prompts.length,1);assert.equal(prompts[0].content[1].receiptId,'receipt-one');assert.equal(uploads[0],14);
 await page.getByRole('button',{name:'Context',exact:true}).click();await page.getByLabel('Session',{exact:true}).selectOption('session-one');await page.getByText(/inspect_file/).waitFor();await page.getByText(/system · system-prompt/).click();await page.getByText('Verify the requested result.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Rooms',exact:true}).click();await page.getByLabel('New room title').fill('Release room');await page.getByRole('button',{name:'Create room',exact:true}).click();await page.getByRole('heading',{name:'Release room',exact:true}).waitFor();await page.getByText('People (1)',{exact:true}).click();await page.getByLabel('Add room member').selectOption('bob');await page.getByRole('button',{name:'Add member',exact:true}).click();await page.getByText('bob',{exact:true}).waitFor();
 await page.getByLabel('Title',{exact:true}).fill('Chosen release plan');await page.getByLabel('Reviewed content').fill('Test the current commit, then publish the reviewed result.');assert(await page.getByRole('button',{name:'Share snapshot'}).isDisabled());await page.getByRole('checkbox',{name:/I reviewed this content/}).check();await page.getByRole('button',{name:'Share snapshot'}).click();await page.getByText('Chosen release plan',{exact:true}).waitFor();
 // Another action advances the revision while this form stays open.
 await page.evaluate(async()=>{const state=await(await fetch('/api/rooms/state')).json();const room=state.rooms[0];await fetch('/api/rooms/act',{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify({action:'rename',id:room.id,revision:room.revision,title:'Renamed elsewhere'})});});
 await page.getByLabel('Title',{exact:true}).fill('Second item');await page.getByLabel('Reviewed content').fill('This should not commit from a stale room.');await page.getByRole('checkbox',{name:/I reviewed this content/}).check();await page.getByRole('button',{name:'Share snapshot'}).click();await page.getByRole('alert').filter({hasText:'This room changed'}).waitFor();await page.getByRole('button',{name:'Refresh rooms',exact:true}).click();await page.getByRole('heading',{name:'Renamed elsewhere',exact:true}).waitFor();assert(await page.getByRole('button',{name:'Share snapshot'}).isDisabled());
 // A workflow shared in the room is shown as steps, and one click keeps a copy.
 const imported=[];await page.route('**/api/missions/act',async(route)=>{imported.push(JSON.parse(route.request().postData()));await route.fulfill({json:{workflow:{id:'w'}}});});
 await page.evaluate(async()=>{const state=await(await fetch('/api/rooms/state')).json();const room=state.rooms[0];await fetch('/api/rooms/act',{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify({action:'share',id:room.id,revision:room.revision,confirmShare:true,kind:'workflow',title:'Release notes',body:JSON.stringify({format:'vertex-workflow/1',name:'Release notes',version:2,inputs:[{name:'release',label:'Release'}],steps:[{title:'Write',prompt:'Write the notes of {{release}}'}]})})});});
 await page.getByRole('button',{name:'Refresh rooms',exact:true}).click();await page.getByText('Workflow, version 2: 1 step, inputs Release.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Add to my workflows',exact:true}).click();await page.getByText('Added. It is in Missions, Workflows.',{exact:true}).waitFor();
 assert.equal(imported.length,1);assert.equal(imported[0].action,'workflow.import');assert.equal(imported[0].from,'alice');assert.equal(imported[0].package.steps[0].title,'Write');
 // A link for someone outside: read, confirmed, shown once, then withdrawn.
 await page.getByLabel('Link title').fill('Notes for Sam');await page.getByLabel('Text to share').fill('The plan, step by step.');
 assert(await page.getByRole('button',{name:'Make the link',exact:true}).isDisabled());
 await page.getByText('I read this text. Anyone with the link may read it.',{exact:true}).click();await page.getByRole('button',{name:'Make the link',exact:true}).click();
 await page.getByText('The link is ready. It is shown only now: copy it.',{exact:true}).waitFor();
 const link=await page.getByLabel('Link',{exact:true}).inputValue();assert.match(link,new RegExp('^'+origin+'/__harness/s/[A-Za-z0-9_-]{32}$'));
 assert.equal((await shares.find(link.split('/').pop())).share.body,'The plan, step by step.');
 page.once('dialog',(dialog)=>dialog.accept());await page.getByRole('button',{name:'Withdraw',exact:true}).click();await page.getByText('No link is active.',{exact:true}).waitFor();
 assert.equal(await shares.find(link.split('/').pop()),null);
 // Notification settings on Today: the choices come from the gate and each change is sent to it.
 const pushState={kinds:[{id:'answer',label:'A chat finished its answer'},{id:'night',label:'The night queue is done'}],events:{answer:true,night:true},quiet:{enabled:false,start:'22:00',end:'07:00',timeZone:null},held:0,webhook:null},pushPosts=[];
 await page.route('**/__harness/api/push',async(route)=>{if(route.request().method()==='POST'){const body=JSON.parse(route.request().postData());pushPosts.push(body);if(body.action==='prefs'){Object.assign(pushState.events,body.events||{});Object.assign(pushState.quiet,body.quiet||{});}
  const hook={address:'https://hooks.example.com/…oken',createdAt:new Date().toISOString(),paused:true,failures:5,maxFailures:5,lastAt:new Date().toISOString(),lastOkAt:null,lastStatus:503,lastError:'The webhook answered 503.'};
  if(body.action==='webhook.set'){pushState.webhook=hook;return route.fulfill({json:{webhook:hook,secret:'whsec_shown_once'}});}
  if(body.action==='webhook.resume'){pushState.webhook={...hook,paused:false,failures:0};return route.fulfill({json:{webhook:pushState.webhook}});}
  if(body.action==='webhook.test')return route.fulfill({json:{ok:true,status:204,error:null,webhook:pushState.webhook}});
  if(body.action==='webhook.remove'){pushState.webhook=null;return route.fulfill({json:{webhook:null}});}}
  await route.fulfill({json:pushState});});
 await page.reload();await page.getByRole('button',{name:'Today',exact:true}).click();await page.getByText('Notification settings',{exact:true}).click();
 assert(await page.getByRole('checkbox',{name:'A chat finished its answer'}).isChecked());await page.getByRole('checkbox',{name:'A chat finished its answer'}).click();
 await page.waitForFunction(()=>!document.querySelector('[data-testid=notify-settings] input[type=checkbox]').checked);assert.deepEqual(pushPosts[0],{action:'prefs',events:{answer:false}});
 // Quiet hours: the time zone starts as the browser's own.
 const zone=await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone);assert.equal(await page.getByLabel('Time zone').inputValue(),zone);
 await page.getByRole('checkbox',{name:/Quiet hours/}).check();await page.getByLabel('From',{exact:true}).fill('23:00');await page.getByRole('button',{name:'Save quiet hours'}).click();await page.getByText('Saved.',{exact:true}).waitFor();
 assert.deepEqual(pushPosts[1],{action:'prefs',quiet:{enabled:true,start:'23:00',end:'07:00',timeZone:zone}});
 // Webhook: the secret is shown once, the paused state is visible, and its owner resumes, tests and removes it.
 await page.getByText(/Quiet hours do not: a webhook is sent at once/).waitFor();
 await page.getByLabel('Webhook address').fill('https://hooks.example.com/services/token');await page.getByRole('button',{name:'Save webhook'}).click();
 assert.equal(await page.getByTestId('webhook-secret').textContent(),'whsec_shown_once');assert.equal(await page.getByTestId('webhook-state').textContent(),'Paused');await page.getByText(/Paused after 5 failures in a row/).waitFor();
 if(process.env.NOTIFY_SCREENSHOT)await page.screenshot({path:resolve(process.env.NOTIFY_SCREENSHOT),fullPage:true});
 await page.getByRole('button',{name:'Resume',exact:true}).click();await page.getByTestId('webhook-state').filter({hasText:'Active'}).waitFor();
 await page.getByRole('button',{name:'Send test',exact:true}).click();await page.getByText('Sent: the webhook answered 204.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Remove',exact:true}).click();await page.getByLabel('Webhook address').waitFor();assert.equal(await page.getByTestId('webhook-secret').count(),0);
 assert.deepEqual(pushPosts.slice(2).map((body)=>body.action),['webhook.set','webhook.resume','webhook.test','webhook.remove']);assert.equal(pushPosts[2].url,'https://hooks.example.com/services/token');
 assert(await page.evaluate(()=>document.querySelector('.vwb').scrollWidth<=window.innerWidth));
 // Pinned chats and tags on Today: a pin keeps a chat at the top, a tag narrows the list.
 const marks=page.getByTestId('chat-marks');await marks.getByText(/^No pinned chat\./).waitFor();assert.equal(await marks.getByTestId('chat-row').count(),0);
 await marks.getByRole('button',{name:'Show recent chats',exact:true}).click();
 const mine=marks.getByTestId('chat-row').filter({hasText:'Existing investigation'}),other=marks.getByTestId('chat-row').filter({hasText:'Captured task'});await other.waitFor();
 await mine.getByRole('button',{name:'Pin Existing investigation',exact:true}).click();await mine.getByRole('button',{name:'Unpin Existing investigation',exact:true}).waitFor();
 assert.match(await marks.getByTestId('chat-row').first().textContent(),/^Existing investigationPinned/,'the pinned chat is first');
 await mine.getByRole('button',{name:'Tags of Existing investigation',exact:true}).click();
 await page.getByLabel('Tags, separated by spaces').fill('<b>');await page.getByRole('button',{name:'Save tags',exact:true}).click();await marks.getByRole('alert').filter({hasText:'A tag is made of letters, digits, dashes and underscores.'}).waitFor();
 await page.getByLabel('Tags, separated by spaces').fill('Work, #to-review');await page.getByRole('button',{name:'Save tags',exact:true}).click();
 await mine.getByRole('button',{name:'#work',exact:true}).waitFor();assert.equal(await marks.getByRole('alert').count(),0);
 const byTag=page.getByRole('group',{name:'Filter by tag'});assert.deepEqual(await byTag.getByRole('button').allTextContents(),['All','#to-review 1','#work 1']);
 await byTag.getByRole('button',{name:'#work 1',exact:true}).click();await other.waitFor({state:'detached'});assert.equal(await marks.getByTestId('chat-row').count(),1);
 await byTag.getByRole('button',{name:'All',exact:true}).click();await other.waitFor();
 if(process.env.MARKS_SCREENSHOT)await page.screenshot({path:resolve(process.env.MARKS_SCREENSHOT),fullPage:true});
 await marks.getByRole('button',{name:'Hide recent chats',exact:true}).click();await other.waitFor({state:'detached'});assert.equal(await mine.count(),1,'a pinned chat stays when the recent ones are hidden');
 const stored=JSON.parse(await readFile(join(root,'workbench.json'),'utf8')).marks;assert.deepEqual(stored.tags,{'session-one':['work','to-review']});assert.deepEqual(Object.keys(stored.pins),['session-one']);
 assert(await page.evaluate(()=>document.querySelector('.vwb').scrollWidth<=window.innerWidth));
 // Cmd+K: tag:name finds the tagged chats.
 await page.evaluate(()=>window.__vertexPalette.open());const tagSearch=page.getByRole('textbox',{name:'Search everything'});await tagSearch.fill('tag:work');
 const tagHit=page.getByTestId('palette-chat').filter({hasText:'Existing investigation'});await tagHit.waitFor();assert.match(await tagHit.textContent(),/^TagExisting investigation#work #to-review/);assert.deepEqual(await tagHit.locator('mark').allTextContents(),['#work']);
 for(const typed of ['tag:WORK','tag:#work','tag:work tag:to-review']){await tagSearch.fill('zz');await tagHit.waitFor({state:'detached'});await tagSearch.fill(typed);await tagHit.waitFor();}
 await tagSearch.fill('tag:work tag:home');await page.getByText('No chat has this tag.',{exact:true}).waitFor();await tagSearch.fill('tag:work zebra');await page.getByText('No chat holds this text.',{exact:true}).waitFor();
 await tagSearch.fill('tag:work walrus');await page.getByTestId('palette-chat').filter({hasText:'Answer'}).waitFor();
 await tagSearch.fill('tag:nothing');await page.getByText('No chat has this tag.',{exact:true}).waitFor();assert.equal(await page.getByTestId('palette-chat').count(),0);
 await tagSearch.press('Escape');
 // Journal: the days with their chats and states, and a day or a week copied as Markdown.
 await page.context().grantPermissions(['clipboard-read','clipboard-write']);
 const [journalAsked]=await Promise.all([page.waitForRequest((request)=>request.url().includes('/api/workbench/journal')),page.getByRole('button',{name:'Journal',exact:true}).click()]);const journal=page.getByTestId('journal'),day=journal.getByTestId('journal-day').first();await day.waitFor();
 // The page says where its days begin: its time zone, and its distance from UTC as a fallback.
 {const sent=new URL(journalAsked.url()).searchParams,here=await page.evaluate(()=>[Intl.DateTimeFormat().resolvedOptions().timeZone,String(-new Date().getTimezoneOffset())]);assert.deepEqual([sent.get('zone'),sent.get('offset')],here);}
 assert.match(await day.locator('h2').textContent(),/^Today, \w+ \d+ \w+ \d{4}$/);
 assert.deepEqual(await day.getByRole('button').filter({has:page.locator('.vx-pill')}).allTextContents(),['Captured taskChatrunning','Existing investigationChatfailed']);
 assert.equal(await journal.getByText(/walrus/).count(),0,'no message text in the journal');
 await day.getByRole('button',{name:/^Copy .* as Markdown$/}).click();await journal.getByRole('status').filter({hasText:/ is copied as Markdown\.$/}).waitFor();
 assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/^## \w+ \d+ \w+ \d{4}\n\nChats:\n- Captured task: running\n- Existing investigation: failed\n$/);
 await journal.getByRole('button',{name:'Copy this week as Markdown',exact:true}).click();await journal.getByText('This week is copied as Markdown.',{exact:true}).waitFor();
 assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/^# Week of Monday \d+ \w+ \d{4}\n\n## [\s\S]*- Existing investigation: failed\n$/);
 if(process.env.JOURNAL_SCREENSHOT)await page.screenshot({path:resolve(process.env.JOURNAL_SCREENSHOT),fullPage:true});
 await page.evaluate(()=>{window.openedSession=null;});await day.getByRole('button',{name:/^Existing investigation/}).click();assert.equal(await page.evaluate(()=>window.openedSession),'session-one');
 assert(await page.evaluate(()=>document.querySelector('.vwb').scrollWidth<=window.innerWidth));
 // Templates with blanks: a plain template goes straight in, one with blanks asks first.
 await page.getByRole('button',{name:'Templates',exact:true}).click();
 for(const [name,prompt] of [['Plain start','No blank here.'],['Review a repo','Review {{repo}} on {{branch|main}}.'],['Compare two','Compare {{first}} with {{second}}. Start with {{ first }}, then {{second}} and {{first}} again. Keep {{#each}} and {{ }}.']]){await page.getByLabel('Name',{exact:true}).fill(name);await page.getByLabel('First prompt',{exact:true}).fill(prompt);await page.getByRole('button',{name:'Save template',exact:true}).click();await page.getByTestId('templates').getByText(name,{exact:true}).waitFor();}
 await page.getByText('Asks for: repo, branch',{exact:true}).waitFor();
 await page.reload();const dock=page.getByTestId('session-templates');await dock.getByText('Start from',{exact:true}).waitFor();
 await dock.getByRole('button',{name:'Plain start',exact:true}).click();await page.waitForFunction(()=>window.composerDraft==='No blank here.');assert.equal(await page.getByTestId('template-blanks').count(),0);
 await dock.getByRole('button',{name:'Review a repo',exact:true}).click();const blanks=page.getByRole('form',{name:'Fill in Review a repo'});await blanks.waitFor();
 assert.equal(await page.evaluate(()=>window.composerDraft),'No blank here.','nothing reaches the composer before the form is sent');
 assert.equal(await blanks.getByLabel('branch (optional)',{exact:true}).inputValue(),'main');assert.equal(await blanks.getByLabel('repo',{exact:true}).evaluate((field)=>field.required&&field===document.activeElement),true);
 await blanks.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await blanks.count(),0);
 await dock.getByRole('button',{name:'Review a repo',exact:true}).click();await blanks.getByLabel('repo',{exact:true}).fill('vertex {{branch}}');await blanks.getByLabel('repo',{exact:true}).press('Enter');
 await page.waitForFunction(()=>window.composerDraft==='Review vertex {{branch}} on main.');await dock.getByText('"Review a repo" is in the composer. Edit it, then send.',{exact:true}).waitFor();assert.equal(await blanks.count(),0);
 // More than 12 blanks: 12 are asked, and the form and the note say which stay as written.
 await page.evaluate(async(prompt)=>{const response=await fetch('/api/workbench/act',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'template.save',name:'Wide form',prompt})});if(!response.ok)throw new Error(await response.text());},Array.from({length:14},(_,i)=>`{{b${i}|d${i}}}`).join(' '));
 await page.reload();await dock.getByText('Start from',{exact:true}).waitFor();
 await dock.getByRole('button',{name:'Wide form',exact:true}).click();const wide=page.getByRole('form',{name:'Fill in Wide form'});await wide.waitFor();
 assert.equal(await wide.locator('input').count(),12);
 assert.equal(await wide.getByTestId('template-left').textContent(),'A template asks for 12 blanks at most. These stay in the text as written: {{b12}}, {{b13}}.');
 await wide.getByRole('button',{name:'Put in the composer',exact:true}).click();
 await page.waitForFunction(()=>String(window.composerDraft||'').endsWith('d11 {{b12|d12}} {{b13|d13}}'));
 await dock.getByText('"Wide form" is in the composer. Edit it, then send. A template asks for 12 blanks at most. These stay in the text as written: {{b12}}, {{b13}}.',{exact:true}).waitFor();
 await page.evaluate(async()=>{const state=await (await fetch('/api/workbench/state')).json();const id=state.templates.find((item)=>item.name==='Wide form').id;await fetch('/api/workbench/act',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'template.delete',id})});});
 // Two blanks are both asked, a name written several times is asked once, in order of first appearance.
 await dock.getByRole('button',{name:'Compare two',exact:true}).click();const two=page.getByRole('form',{name:'Fill in Compare two'});await two.waitFor();
 assert.deepEqual(await two.locator('label span').allTextContents(),['first','second']);assert.equal(await two.locator('input').count(),2);
 assert.deepEqual(await two.locator('input').evaluateAll((fields)=>fields.map((field)=>[field.value,field.required])),[['',true],['',true]]);
 // Cancel, with something typed, leaves the composer as it was and says nothing.
 const draftBefore=await page.evaluate(()=>window.composerDraft);await two.getByLabel('first',{exact:true}).fill('typed then dropped');await two.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(await two.count(),0);assert.equal(await page.evaluate(()=>window.composerDraft),draftBefore);assert.equal(await dock.getByRole('status').filter({hasText:'Compare two'}).count(),0);
 // Opened again, the form is empty: what was typed before Cancel is gone.
 await dock.getByRole('button',{name:'Compare two',exact:true}).click();assert.equal(await two.getByLabel('first',{exact:true}).inputValue(),'');
 // A required blank left empty keeps the form open (the browser asks for it), and one made of spaces is refused by name.
 await two.getByLabel('first',{exact:true}).fill('x');await two.getByRole('button',{name:'Put in the composer',exact:true}).click();assert.equal(await two.count(),1);assert.equal(await page.evaluate(()=>window.composerDraft),draftBefore);
 await two.getByLabel('second',{exact:true}).fill('   ');await two.getByRole('button',{name:'Put in the composer',exact:true}).click();await dock.getByRole('status').filter({hasText:'Fill in "second".'}).waitFor();assert.equal(await two.count(),1);assert.equal(await page.evaluate(()=>window.composerDraft),draftBefore);
 // A value is text: "{{second}}", "$&", "$1" and markup go in as typed, and are not filled a second time.
 await two.getByLabel('first',{exact:true}).fill('{{second}} $& $1 $$ <b>x</b>');await two.getByLabel('second',{exact:true}).fill('{{first}} \\n $`');await two.getByRole('button',{name:'Put in the composer',exact:true}).click();
 await page.waitForFunction(()=>window.composerDraft.startsWith('Compare '));
 assert.equal(await page.evaluate(()=>window.composerDraft),'Compare {{second}} $& $1 $$ <b>x</b> with {{first}} \\n $`. Start with {{second}} $& $1 $$ <b>x</b>, then {{first}} \\n $` and {{second}} $& $1 $$ <b>x</b> again. Keep {{#each}} and {{ }}.');
 assert.equal(await two.count(),0);await dock.getByText('"Compare two" is in the composer. Edit it, then send.',{exact:true}).waitFor();
 // "?" typed in the blank form, or in a composer like dsh's, is text and opens nothing.
 await dock.getByRole('button',{name:'Review a repo',exact:true}).click();await blanks.getByLabel('repo',{exact:true}).focus();await page.keyboard.press('?');assert.equal(await blanks.getByLabel('repo',{exact:true}).inputValue(),'?');assert.equal(await page.getByTestId('vertex-shortcuts').count(),0);await blanks.getByRole('button',{name:'Cancel',exact:true}).click();
 const composer=page.locator('#composer');await composer.focus();await page.keyboard.type('why? and how?');assert.equal(await composer.textContent(),'why? and how?');assert.equal(await page.getByTestId('vertex-shortcuts').count(),0);
 await composer.evaluate((box)=>{box.innerHTML='text <span contenteditable="false" id="chip">@file</span> more';});await page.locator('#chip').click();await page.keyboard.press('?');assert.equal(await page.getByTestId('vertex-shortcuts').count(),0,'a chip inside the composer is still the composer');
 await composer.evaluate((box)=>{box.textContent='';box.blur();});
 await page.evaluate(async()=>{const state=await(await fetch('/api/workbench/state')).json();for(const item of state.templates)await fetch('/api/workbench/act',{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify({action:'template.delete',id:item.id})});});
 await page.reload();await page.getByTestId('today').waitFor();
 // Pins and tags are still there after the page is loaded again: they are kept on the server, per person.
 {const kept=page.getByTestId('chat-marks').getByTestId('chat-row');await kept.first().waitFor();assert.equal(await kept.count(),1);assert.match(await kept.first().textContent(),/^Existing investigationPinned.*#work#to-review/);}
 // The week card: nothing while the gate has no words for it, then one line of text with a link to Usage.
 assert.equal(await page.getByTestId('week').count(),0);week={words:'3 chats, 2 mission runs <img src=x onerror="window.pwned=2">'};
 await page.reload();const card=page.getByTestId('week');await card.waitFor();assert.equal(await card.locator('.vx-item-text').textContent(),'Your last 7 days3 chats, 2 mission runs <img src=x onerror="window.pwned=2">');
 assert.equal(await card.locator('img').count(),0);assert.equal(await page.evaluate(()=>window.pwned),undefined);assert.equal(await card.getByRole('link',{name:'Usage',exact:true}).getAttribute('href'),'/__harness/usage');week={};
 // Cmd+K: what is typed is also searched in the text of the chats, server side.
 await page.evaluate(()=>window.__vertexPalette.open());const search=page.getByRole('textbox',{name:'Search everything'});await search.waitFor();
 const asked=[];page.on('request',(request)=>{if(request.url().includes('/api/workbench/search'))asked.push(new URL(request.url()).searchParams.get('q'));});
 await search.pressSequentially('walrus rep',{delay:20});
 const anyHit=page.getByTestId('palette-chat'),hit=anyHit.filter({hasText:'Existing investigation'});await hit.waitFor();
 assert.deepEqual(asked,['walrus rep'],'one request after the typing pauses');
 assert.equal(await page.getByTestId('palette-chats').locator('strong').textContent(),'Chats');
 assert.match(await hit.textContent(),/^AnswerExisting investigationThe walrus report is in <b>docs\/report\.md<\/b>, second section\..*2026/);
 assert.deepEqual(await hit.locator('mark').allTextContents(),['walrus','rep','rep']);
 assert.equal(await hit.locator('b,img').count(),0,'a snippet is text, never markup');
 await search.fill('onerror');await anyHit.filter({hasText:'You wrote'}).first().waitFor();assert((await hit.textContent()).includes('Where is the <img src=x onerror="window.pwned=1"> walrus report?'));assert.equal(await page.evaluate(()=>window.pwned),undefined);assert.equal(await page.locator('[data-testid=vertex-palette] img').count(),0);
 await search.fill('zzzz');await page.getByText('No chat holds this text.',{exact:true}).waitFor();assert.equal(await anyHit.count(),0);
 // What is typed is text, not a pattern: regex signs find themselves or nothing, and never break the search.
 for(const typed of ['.*','(walrus','[a-z]+','\\d','^The','repor?','a|b','%zz','&q=walrus','#walrus']){await search.fill(typed);await page.getByText('No chat holds this text.',{exact:true}).waitFor();await page.waitForFunction((q)=>!document.querySelector('[data-testid=palette-chat]'),typed);}
 await search.fill('report.md</b>,');await hit.waitFor();assert.deepEqual(await hit.locator('mark').allTextContents(),['report.md</b>,']);
 await search.fill('src=x onerror="window.pwned=1">');await hit.locator('mark').filter({hasText:'src=x'}).waitFor();assert.deepEqual(await hit.locator('mark').allTextContents(),['src=x','onerror="window.pwned=1">']);
 await search.fill('walrus');await hit.waitFor();await search.press('ArrowDown');assert.equal(await hit.getAttribute('aria-selected'),'true');await search.press('Enter');
 // The row may still be the one of the text typed before: Enter then waits for the rows of this text.
 await page.waitForFunction(()=>window.openedSession==='session-one');assert.equal(await page.getByTestId('vertex-palette').count(),0);
 // Enter while the rows on screen still answer the text typed before: nothing of the earlier text opens.
 await page.evaluate(()=>{window.openedSession=null;window.__vertexPalette.open();});
 await search.fill('walrus');await hit.waitFor();
 let hold=null;await page.route('**/api/workbench/search*',async(route)=>{await new Promise((go)=>{hold=go;});await route.continue();});
 await search.fill('zzzz');
 assert.equal(await hit.count(),1,'the earlier row is still shown while the new search runs');
 assert.equal(await hit.evaluate((row)=>row.style.opacity),'0.5','and shown paler');
 await search.press('Enter');await page.waitForTimeout(150);
 assert.equal(await page.evaluate(()=>window.openedSession),null,'Enter did not open the row of the earlier text');
 assert.equal(await page.getByTestId('vertex-palette').count(),1);
 await page.waitForFunction(()=>true);while(!hold)await page.waitForTimeout(20);hold();hold=null;
 await page.getByText('No chat holds this text.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.openedSession),null,'and nothing matches the new text, so nothing opens');
 assert.equal(await page.getByTestId('vertex-palette').count(),1);
 // Enter pressed before the rows of the text arrive waits for them, then opens the selected one.
 await search.fill('onerror');await search.press('Enter');await page.waitForTimeout(150);
 assert.equal(await page.evaluate(()=>window.openedSession),null);
 while(!hold)await page.waitForTimeout(20);hold();hold=null;
 await page.waitForFunction(()=>typeof window.openedSession==='string');assert.equal(await page.getByTestId('vertex-palette').count(),0);
 // A kept Enter is dropped when the text changes before the rows arrive.
 await page.evaluate(()=>{window.openedSession=null;window.__vertexPalette.open();});
 await search.fill('onerror');await search.press('Enter');await search.fill('onerro');
 while(!hold)await page.waitForTimeout(20);hold();hold=null;
 await anyHit.first().waitFor();await page.waitForTimeout(150);
 assert.equal(await page.evaluate(()=>window.openedSession),null);assert.equal(await page.getByTestId('vertex-palette').count(),1);
 await page.unroute('**/api/workbench/search*');
 // A panel is matched as the text is typed: Enter opens it at once, search or no search.
 await page.route('**/api/workbench/search*',()=>{/* never answered */});
 await search.fill('Capabilities');await search.press('Enter');assert.equal(await page.getByTestId('vertex-palette').count(),0);assert.equal(await page.evaluate(()=>window.selectedPanel),'capability-profiles');
 await page.unroute('**/api/workbench/search*');
 // A module an admin switched off leaves the palette as it leaves the sidebar: the gate names the hidden rows in a meta tag.
 // Missions is a plugin: its client adds its panel to the palette, as here.
 await page.evaluate(()=>{(window.__vertexPanels??=[]).push(['missions','Missions']);const meta=document.createElement('meta');meta.name='harness-switched-off';meta.content='["Missions","Knowledge"]';document.head.append(meta);window.__vertexPalette.open();});
 await search.fill('Missions');await page.waitForTimeout(100);assert.equal(await page.getByRole('option',{name:/^Panel\s*Missions/}).count(),0);
 await search.fill('Knowledge');await page.waitForTimeout(100);assert.equal(await page.getByRole('option',{name:/^Panel\s*Knowledge/}).count(),0);
 await search.fill('Automations');assert.equal(await page.getByRole('option',{name:/^Panel\s*Automations/}).count(),1);await search.press('Escape');
 await page.evaluate(()=>{document.querySelector('meta[name="harness-switched-off"]').content='not json';window.__vertexPalette.open();});
 await search.fill('Missions');assert.equal(await page.getByRole('option',{name:/^Panel\s*Missions/}).count(),1);await search.press('Escape');
 await page.evaluate(()=>document.querySelector('meta[name="harness-switched-off"]').remove());
 // A title match is the session row already listed, not a second row.
 await page.evaluate(()=>window.__vertexPalette.open());await search.fill('Existing inv');await page.getByText('No chat holds this text.',{exact:true}).or(page.getByTestId('palette-chats')).first().waitFor();await page.waitForTimeout(500);assert.equal(await anyHit.count(),0);assert.equal(await page.getByRole('option',{name:/^Session\s*Existing investigation/}).count(),1);
 await search.press('Escape');assert.equal(await page.getByTestId('vertex-palette').count(),0);
 // Download as Markdown: from the menu of a chat, and from Cmd+K for the open chat.
 const saved=async(download)=>{const path=join(root,'download-'+Date.now()+'.md');await download.saveAs(path);return {name:download.suggestedFilename(),text:await readFile(path,'utf8')};};
 const item=page.getByRole('menuitem',{name:'Download as Markdown',exact:true});await item.scrollIntoViewIfNeeded();
 let [download]=await Promise.all([page.waitForEvent('download'),item.click()]);let file=await saved(download);
 assert.match(file.name,/^existing-investigation-\d{4}-\d\d-\d\d\.md$/);assert.equal(await page.evaluate(()=>window.menuOpen),false);
 assert.match(file.text,/^# Existing investigation\n\n- Date: \d{4}-\d\d-\d\d \d\d:\d\d UTC\n- Model: local\/spark\n- Chat: session-one\n\n## You\n\nWhere is the <img src=x onerror="window\.pwned=1"> walrus report\?\n\n## Assistant\n\nThe walrus report is in <b>docs\/report\.md<\/b>, second section\.\n$/);
 await page.evaluate(()=>{window.__vxSession=null;window.__vertexPalette.open();});await search.fill('download markdown');await search.press('Enter');await page.getByText('Open the chat you want to download first.',{exact:true}).waitFor();
 await page.evaluate(()=>{window.__vxSession='session-one';window.__vertexPalette.open();});await search.fill('download markdown');
 [download]=await Promise.all([page.waitForEvent('download'),search.press('Enter')]);file=await saved(download);assert.match(file.name,/^existing-investigation-/);assert(file.text.startsWith('# Existing investigation\n'));
 await page.getByText('Saved as '+file.name+'.',{exact:true}).waitFor();await page.evaluate(()=>{window.__vxSession=null;});
 // "?" lists the keyboard shortcuts, unless it is typed in a field.
 const keys=page.getByRole('dialog',{name:'Keyboard shortcuts'});
 await page.getByRole('button',{name:'Inbox',exact:true}).click();const filter=page.getByRole('searchbox',{name:'Filter attention items'});await filter.focus();await page.keyboard.press('?');assert.equal(await filter.inputValue(),'?');assert.equal(await keys.count(),0);await filter.fill('');
 // Also text in a multi-line field, in a select, and in the Cmd+K search; Ctrl+? and a held key open nothing.
 await page.getByRole('button',{name:'Capture',exact:true}).click();const area=page.locator('textarea');await area.focus();await page.keyboard.type('What? Why?');assert.equal(await area.inputValue(),'What? Why?');assert.equal(await keys.count(),0);await area.fill('');
 await page.getByLabel('Project workspace').focus();await page.keyboard.press('?');assert.equal(await keys.count(),0);
 await page.evaluate(()=>window.__vertexPalette.open());await search.focus();await page.keyboard.press('?');assert.equal(await search.inputValue(),'?');assert.equal(await keys.count(),0);await search.press('Escape');
 await page.getByRole('button',{name:'Inbox',exact:true}).click();await page.getByRole('button',{name:'Refresh',exact:true}).focus();await page.keyboard.press('Control+?');assert.equal(await keys.count(),0);
 const refresh=page.getByRole('button',{name:'Refresh',exact:true});await refresh.focus();await page.keyboard.press('?');await keys.waitFor();
 assert.equal(await keys.getAttribute('aria-modal'),'true');assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Close');
 assert.deepEqual(await keys.locator('h3').allTextContents(),['Harness','In the search','Browser panel, in a comment','App','Composer']);
 assert.deepEqual(await keys.locator('dt').allTextContents(),['Search chats, panels and actions','Show the keyboard shortcuts','Move in the list','Open the selected row','Close','Add the comment','Cancel','Open settings','Send the message']);
 assert.deepEqual(await keys.locator('section').nth(3).locator('kbd').allTextContents(),['Ctrl',',']);
 // Tab stays in the dialog, a second "?" does nothing, Escape closes and the focus goes back.
 for(const expected of ['Shortcuts','Close','Shortcuts'])  {await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')||document.activeElement.textContent),expected);}
 await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Close');
 await page.keyboard.press('?');assert.equal(await keys.count(),1);
 await page.keyboard.press('Escape');assert.equal(await keys.count(),0);assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Refresh');
 // Also from Cmd+K, and the Close button and a click outside close it.
 await page.evaluate(()=>window.__vertexPalette.open());await search.fill('keyboard shortcuts');await search.press('Enter');await keys.waitFor();assert.equal(await page.getByTestId('vertex-palette').count(),0);
 await keys.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await keys.count(),0);
 await page.evaluate(()=>window.__vertexShortcuts.open());await keys.waitFor();await page.mouse.click(5,5);assert.equal(await keys.count(),0);
 await page.getByRole('button',{name:'Today',exact:true}).click();
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Capture',exact:true}).click();assert(await page.getByRole('button',{name:'Create session'}).isVisible());assert(await page.evaluate(()=>document.querySelector('.vwb').scrollWidth<=window.innerWidth));
 // Dictation through the harness's speech model: off until the gate says it is live.
 voice.on=true;await page.getByRole('button',{name:'Today',exact:true}).first().click();await page.getByRole('button',{name:'Capture',exact:true}).click();
 await page.locator('textarea').fill('Before after');await page.locator('textarea').evaluate((area)=>area.setSelectionRange(6,6));
 await page.getByRole('button',{name:'Dictate',exact:true}).click();await page.getByTestId('dictation-status').filter({hasText:/Recording 0:0\d/}).waitFor();
 // Escape throws the recording away: nothing is sent, nothing is written.
 await page.keyboard.press('Escape');await page.getByRole('button',{name:'Dictate',exact:true}).waitFor();assert.equal(voice.heard.length,0);assert.equal(await page.locator('textarea').inputValue(),'Before after');
 await page.getByRole('button',{name:'Dictate',exact:true}).click();await page.getByTestId('dictation-status').waitFor();await page.waitForTimeout(1300);
 await page.getByRole('button',{name:'Stop dictation',exact:true}).click();await page.getByRole('button',{name:'Dictate',exact:true}).waitFor();
 assert.equal(await page.locator('textarea').inputValue(),'Before words from the microphone after');
 assert.equal(voice.heard.length,1);assert.match(voice.heard[0].type,/^audio\/(webm|mp4|ogg)/);assert.equal(voice.heard[0].header,'1');assert(voice.heard[0].bytes>0);
 assert.equal(prompts.length,1,'dictation never sends anything by itself');
 if(process.env.WORKBENCH_SCREENSHOT)await page.screenshot({path:resolve(process.env.WORKBENCH_SCREENSHOT),fullPage:true});
 assert.deepEqual(errors,[]);console.log('Workbench Chromium passed: inbox sources, file capture, context, room membership/sharing/stale revisions, pinned chats and tags, tag search, journal, template blanks, chat search in the palette, Markdown download, shortcuts overlay, mobile layout, dictation.');
}finally{await browser.close();await new Promise((done)=>server.close(done));rooms.dispose();await rm(root,{recursive:true,force:true});}
