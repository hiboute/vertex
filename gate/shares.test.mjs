import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSharesGate,PAGE_PREFIX} from './shares.mjs';
import {shareBody,sharePage,shareGonePage} from './pages.mjs';

const root=await mkdtemp(join(tmpdir(),'vertex-shares-'));
const file=join(root,'shares.json');
let clock=Date.parse('2026-11-10T12:00:00Z');
const gate=createSharesGate({storagePath:file,publicOrigin:'https://harness.example',now:()=>clock});
const alice={id:1,login:'alice'},bob={id:2,login:'bob'};
let actor=alice,service=false;
const server=createServer(async(req,res)=>{if(!await gate.handle(req,res,{user:actor,access:{service},origin:'https://harness.example'})){res.writeHead(404);res.end();}});
await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
async function call(body,headers={}){const response=await fetch(base+(body?'/api/shares/act':'/api/shares/state'),{method:body?'POST':'GET',headers:{'content-type':'application/json',origin:'https://harness.example','x-harness':'1',...headers},body:body?JSON.stringify(body):undefined});return {status:response.status,...await response.json()};}
const good={action:'create',kind:'session',title:'Login bug',body:'## Asked\n\nFix the login.\n\n## Answered\n\nDone.',days:7,confirmShare:true};
const tokenOf=(url)=>url.slice(('https://harness.example'+PAGE_PREFIX).length);
let made;

await test('a link is made only by a signed-in person, from the harness page, after a confirmation',async()=>{
 actor=null;assert.equal((await call()).status,403);actor=alice;service=true;assert.equal((await call(good)).status,403);service=false;
 assert.equal((await call(good,{origin:'https://other.example'})).status,403);
 assert.equal((await call(good,{'x-harness':''})).status,403);
 assert.equal((await call({...good,confirmShare:false})).status,400);
 assert.equal((await call({...good,days:0})).status,400);assert.equal((await call({...good,days:31})).status,400);assert.equal((await call({...good,days:1.5})).status,400);
 assert.equal((await call({...good,kind:'file'})).status,400);
 assert.equal((await call({...good,body:'API_TOKEN=abcdefg123456'})).status,400);
 assert.equal((await call({...good,title:'gh' + 'p_abcdefghijklmnopqrstuvwx'})).status,400);
 made=await call(good);assert.equal(made.status,200);
 assert.match(made.url,/^https:\/\/harness\.example\/__harness\/s\/[A-Za-z0-9_-]{32}$/);
 assert.equal(made.share.expiresAt,'2026-11-17T12:00:00.000Z');assert.equal(made.share.body,undefined);assert.equal(made.share.tokenHash,undefined);
});

await test('the stored file does not hold the link, and the list never returns the text',async()=>{
 const raw=await readFile(file,'utf8');assert.ok(!raw.includes(tokenOf(made.url)));
 const state=await call();assert.equal(state.shares.length,1);assert.equal(state.shares[0].title,'Login bug');assert.equal(state.shares[0].body,undefined);assert.equal(state.shares[0].characters,good.body.length);
 actor=bob;assert.equal((await call()).shares.length,0);assert.equal((await call({action:'revoke',id:made.share.id})).status,404);actor=alice;
});

await test('the page is found by its token only, counts its views, and ends with the expiry or a withdrawal',async()=>{
 assert.equal(await gate.find('nope'),null);assert.equal(await gate.find('a'.repeat(32)),null);assert.equal(await gate.find(undefined),null);
 const found=await gate.find(tokenOf(made.url));assert.equal(found.share.title,'Login bug');assert.equal(found.share.body,good.body);assert.equal(found.share.authorLogin,'alice');assert.equal(found.share.authorId,undefined);
 // A view is counted behind the page, two writes of the file one after the other: on a busy machine they took more
 // than the 80 ms this test once slept, so it looks until both are there.
 await gate.find(tokenOf(made.url));for(const until=Date.now()+5000;Date.now()<until&&(await call()).shares[0].views<2;)await new Promise((resolve)=>setTimeout(resolve,20));
 assert.equal((await call()).shares[0].views,2);
 const short=await call({...good,title:'One day',days:1});
 clock+=86_400_000+1;assert.deepEqual(await gate.find(tokenOf(short.url)),{gone:true});assert.equal((await call()).shares.length,1);
 assert.equal((await call({action:'revoke',id:made.share.id})).revoked,made.share.id);
 assert.equal(await gate.find(tokenOf(made.url)),null);assert.equal((await call()).shares.length,0);
});

await test('a person keeps at most fifty live links',async()=>{
 for(let i=0;i<50;i++)assert.equal((await call({...good,title:`Link ${i}`})).status,200);
 const over=await call(good);assert.equal(over.status,400);assert.match(over.error,/revoke one first/);
});

await test('the page shows the text as text: nothing in it becomes markup',()=>{
 const html=shareBody('# Title\n\n## You\n\n<script>alert(1)</script>\n[x](javascript:alert(1))\n\n```js\nconst a = "<b>";\n```\n\nlast');
 assert.match(html,/<h2>Title<\/h2>/);assert.match(html,/<h3>You<\/h3>/);assert.ok(!html.includes('<script>'));assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;\n\[x\]\(javascript:alert\(1\)\)/);
 assert.match(html,/<pre>const a = &quot;&lt;b&gt;&quot;;<\/pre>/);assert.match(html,/<p>last<\/p>/);
 assert.match(shareBody('```\nopen <i>'),/<pre>open &lt;i&gt;<\/pre>/);
 const page=sharePage({title:'<img src=x>',kind:'session',body:'hello',authorLogin:'alice',createdAt:'2026-11-10T12:00:00Z',expiresAt:'2026-11-17T12:00:00Z'});
 assert.ok(!page.includes('<img src=x>'));assert.match(page,/A chat shared by alice on 10 November 2026/);assert.match(page,/stops working on 17 November 2026/);assert.ok(!/<script/i.test(page));
 assert.match(shareGonePage(),/not available/);
});

server.close();await rm(root,{recursive:true,force:true});
