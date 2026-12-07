/** Human attention, context inspection and mobile capture for the signed-in dsh. */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir, setPriority } from 'node:os';
import { join } from 'node:path';
import { createStore, bounded, InputError } from '@local/vertex-kit/store';
import { redact } from '@local/vertex-kit/redact';
import { createChatSearch } from '@local/vertex-kit/search';
import { chatMarkdown, markdownFilename } from '@local/vertex-kit/markdown';
import { answerOf, bookmarksFilename, bookmarksMarkdown, bookmarksOf, bookmarksView, changeBookmarks, changeMarks, chatIds, chatsView, marksOf, tagChats } from './marks.js';
import { blanksLeft, fillTemplate, templateBlanks } from './blanks.js';
import { createJournal } from './journal.js';
import { inspectSession } from '@local/vertex-kit/session-inspect';
import { draftIds, readDraft, saveDraft } from './drafts.js';
import { REMINDER_ACTIONS, aheadNotices, changeReminders, dueNotices, remindersOf, remindersView, repeatOf, weekView } from './reminders.js';

export const inject = ['connection', 'sessionController'];
const MAX_CAPTURE_BYTES = 12 * 1024 * 1024;
const SOURCES = [
  {id:'missions', path:'/api/missions/state', panel:'missions'},
  {id:'automations', path:'/api/automations/state', panel:'automations'},
  {id:'memory', path:'/api/project-memory/state', panel:'project-memory'},
  {id:'connectors', path:'/api/mcp-connectors/connectors', panel:'settings'},
  {id:'runtime', path:'/api/runtime-tools/state', panel:'runtime-tools'},
  {id:'compute', path:'/api/compute-lab/state', panel:'compute-lab'},
  // Sources of plugins (vertex-plugins): not listed as unavailable where the plugin is not installed.
  {id:'investigations', path:'/api/investigation-lab/state', panel:'investigation-lab', optional:true},
  {id:'browser', path:'/api/steel-browser/work?action=inbox', panel:'steel-browser', optional:true},
  // The outside: failed checks and review comments on the chats' pull
  // requests (git-pr-status), and what the harness itself reports (the gate).
  {id:'pulls', path:'/api/git-pr-status/attention', panel:null},
  {id:'harness', path:'/__harness/api/attention', panel:null},
];
// The Steel session id of a chat's browser, as the Steel MCP names it (uuid5 of "chat-" and a hash of the
// chat): the browser work inbox of the Steel plugin names its items by it, and the Today page finds their chat.
const STEEL_ID_NAMESPACE = '5b0f3d1e-6c2a-5e8f-9a47-3e6d2c1b7f10';
function chatBrowser(chat) { return `chat-${createHash('sha256').update(chat).digest('hex').slice(0, 10)}`; }
function steelIdFor(name) {
  const ns = Buffer.from(STEEL_ID_NAMESPACE.replace(/-/g, ''), 'hex');
  const b = createHash('sha1').update(ns).update(String(name), 'utf8').digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const textBlocks = (content) => Array.isArray(content) ? content.filter((part) => part?.type === 'text').map((part) => part.text).join('\n') : '';
const response = (value, status=200) => Response.json(value, {status, headers:{'cache-control':'no-store'}});
const titleOf = (row) => typeof row.projections?.values?.title === 'string' ? row.projections.values.title : row.projections?.values?.title?.title || `Session ${row.sessionId.slice(0,8)}`;
const safeTitle = (value) => redact(String(value || '')).slice(0,240);
function optional(ctx, name) { try { return ctx.get?.(name) ?? ctx[name]; } catch { return undefined; } }
async function readBody(request, max = 64 * 1024) {
  const raw = await request.text();
  if (Buffer.byteLength(raw) > max) throw new InputError('Request is too large.', 413);
  let body;
  try { body = JSON.parse(raw); } catch { throw new InputError('Invalid JSON.'); }
  // Every route reads fields by name: null, a list or a bare value is not a request.
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new InputError('Send a JSON object.');
  return body;
}
export function validateCapture(body) {
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(body?.requestId || '')) throw new InputError('A stable capture requestId is required.');
  const title = bounded(body.title || 'Captured task', 'Title', 160);
  const text = bounded(body.text, 'Instructions', 20000, false);
  const url = bounded(body.url, 'URL', 2000, false);
  if (url) {
    let parsed; try { parsed = new URL(url); } catch { throw new InputError('Enter a valid HTTP or HTTPS URL.'); }
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new InputError('Enter an HTTP or HTTPS URL without embedded credentials.');
  }
  const workspaceId = bounded(body.workspaceId, 'Project', 160, false);
  const files = body.files ?? [];
  if (!Array.isArray(files) || files.length > 4) throw new InputError('Attach at most four files.');
  let total = 0;
  const checked = files.map((file) => {
    const name = bounded(file?.name, 'File name', 160);
    if (/[\\/\x00-\x1f]/.test(name) || name === '.' || name === '..') throw new InputError('File names cannot contain paths.');
    const data = file?.data;
    if (typeof data !== 'string' || data.length > 12*1024*1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) throw new InputError('File data must be bounded canonical base64.');
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length || bytes.length > 8*1024*1024) throw new InputError('Each file must contain 1 byte–8 MiB.');
    total += bytes.length;
    return {name, data, size:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex')};
  });
  if (total > MAX_CAPTURE_BYTES) throw new InputError('Attachments exceed 12 MiB.', 413);
  if (!text && !url && checked.length === 0) throw new InputError('Add instructions, a URL, or a file.');
  return {requestId:body.requestId, title, text, url, workspaceId, files:checked};
}

// The last turn was cut under the agent: the process stopped (a deploy that
// ran out of patience, a crash). dsh closes such a turn as "interrupted" when
// it loads the session again; a log that was never reloaded has a start with
// no end. A turn a person stopped ends as "aborted" and is left alone.
export function cutTurn(events) {
  const last = (events ?? []).findLast((event) => event.type === 'turn/start');
  if (!last) return null;
  const end = events.find((event) => event.type === 'turn/end' && event.seq > last.seq);
  if (end && end.data?.reason?.kind !== 'interrupted') return null;
  return {turn: last.data?.turn ?? null, seq: last.seq, time: last.time ?? null};
}
const eventText = (event) => (event?.data?.content ?? event?.data?.message?.content ?? []).filter((part) => part?.type === 'text').map((part) => part.text).join('\n').trim();
// The first prompt of a chat that continues another one: what was asked, in
// the person's words, and where the agent had got to, in its own.
export function handoffText({title, sessionId, events}) {
  const asks = (events ?? []).filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'user').map(eventText).filter(Boolean);
  const last = eventText((events ?? []).findLast((event) => event.type === 'assistant/message' && eventText(event)));
  const clip = (value, max) => value.length > max ? `${value.slice(0, max)}\n[cut]` : value;
  return [
    `Continue the work of an earlier chat, "${title}" (${sessionId}). It is not in your context: what follows is its hand-off.`,
    asks.length ? `What was asked, oldest first:\n${asks.slice(0, 1).concat(asks.slice(1).slice(-6)).map((ask, i) => `${i + 1}. ${clip(redact(ask), 1500)}`).join('\n')}` : '',
    last ? `Where it stopped (its last message):\n${clip(redact(last), 5000)}` : 'It had not answered yet.',
    'Start by checking the current state of the workspace (git status, open pull requests, files mentioned above), then go on. What I want next: ',
  ].filter(Boolean).join('\n\n');
}
// A chat as a text someone outside can read: what the person wrote and the
// agent's last answer of each turn, credentials removed. The person reviews
// it before a link is made (gate/shares.mjs).
export function shareText({events, max = 100_000}) {
  const parts = [];
  let answer = '';
  const flush = () => { if (answer) parts.push(`## Answered\n\n${redact(answer)}`); answer = ''; };
  for (const event of events ?? []) {
    if (event.type === 'user/message' && (!event.data?.source?.kind || event.data.source.kind === 'user')) {
      const text = eventText(event);
      if (!text) continue;
      flush(); parts.push(`## Asked\n\n${redact(text)}`);
    } else if (event.type === 'assistant/message') { const text = eventText(event); if (text) answer = text; }
  }
  flush();
  let text = parts.join('\n\n');
  if (text.length > max) text = `[The earlier part of this chat is left out.]\n\n${text.slice(-max)}`;
  return text;
}
// What an outside caller (the gate's MCP door, gate/mcp.mjs) is told about a
// chat: whether it still runs, how its last turn ended, what it asks the
// person, and its last answer.
export function remoteView({row, events, max = 20_000}) {
  const end = (events ?? []).findLast((event) => event.type === 'turn/end');
  const asked = eventText((events ?? []).findLast((event) => event.type === 'user/message' && (!event.data?.source?.kind || event.data.source.kind === 'user') && eventText(event)));
  const answer = eventText((events ?? []).findLast((event) => event.type === 'assistant/message' && eventText(event)));
  const clip = (value) => (value.length > max ? `${value.slice(0, max)}\n[cut]` : value);
  const reason = end?.data?.reason?.kind ?? null;
  return {
    sessionId: row.sessionId, title: safeTitle(titleOf(row)), running: Boolean(row.running), updatedAt: new Date(row.updatedAt).toISOString(),
    state: row.running ? 'running' : !end ? 'not started' : reason === 'completed' ? 'finished' : `stopped (${reason})`,
    ...(reason && reason !== 'completed' && end.data.reason.error?.message ? {error: redact(String(end.data.reason.error.message)).slice(0, 500)} : {}),
    questions: (row.projections?.values?.userQuestions?.active ?? []).flatMap((item) => (item.questions ?? []).map((q) => String(q.question ?? ''))).filter(Boolean).slice(0, 8),
    lastRequest: clip(asked).slice(0, 2000), lastAnswer: clip(answer),
  };
}
export const RESUME_NOTE = 'The harness restarted while you were working, and your last turn was cut before it finished. Check the state of anything you were in the middle of (files, commands, pull requests), then continue from where you stopped. If the work was already complete, say so briefly.';

export function contextSnapshot({sessionId, session, inspection}) {
  const events = inspection?.events ?? session?.snapshotEvents?.() ?? [];
  const headerEvent = events.findLast((event) => event.type === 'request/header');
  const route = events.findLast((event) => event.type === 'request/context')?.data;
  const header = headerEvent?.data?.header;
  let messages = null;
  try { messages = session?.deriveMessages?.() ?? null; } catch { /* an unavailable projection stays unknown */ }
  const components = (messages ?? []).map((message, index) => ({
    index, role:message.role, source:message.source?.kind || 'unknown',
    characters:textBlocks(message.content).length,
    attachments:(message.content ?? []).filter((block) => block.type !== 'text' && block.type !== 'thinking').length,
    // Only instructions and injected context are expanded; no tool outputs or
    // private reasoning are copied into this inspection response.
    preview:message.role === 'system' || message.role === 'developer' || (message.role === 'user' && message.source?.kind && message.source.kind !== 'user') ? redact(textBlocks(message.content)).slice(0,20000) : null,
  }));
  const tools = (header?.tools ?? []).map((tool) => ({name:String(tool.name), description:redact(tool.description || '').slice(0,1000), schemaCharacters:JSON.stringify(tool).length}));
  const latestUsage = events.findLast((event) => event.type === 'assistant/message' && event.data?.usage)?.data?.usage;
  return {
    sessionId, observedAt:new Date().toISOString(), asOfSeq:events.at(-1)?.seq ?? null,
    basis:headerEvent ? 'last-recorded-request' : 'no-recorded-request',
    model:header ? {provider:header.config?.provider ?? null, model:header.config?.model ?? null, reasoningEffort:header.config?.reasoningEffort ?? null} : null,
    contextWindow:route?.contextWindow ?? null, tools, toolsKnown:Boolean(headerEvent), components,
    totalCharacters:messages ? components.reduce((sum,item) => sum+item.characters,0) : null,
    lastReportedUsage: latestUsage ? Object.fromEntries(Object.entries(latestUsage).filter(([,v])=>typeof v==='number')) : null,
    unknowns:[...(messages ? [] : ['The active message projection is unavailable for this cold session. Open the session to inspect its assembled messages.']), 'Token count for the next request is unknown until the selected adapter reports it.', 'This snapshot describes recorded context. A future step may change instructions, memory, tools, or attachments.'],
  };
}

/** The chat a shell command belongs to, from the text of its /proc environ. */
export const chatOfProcess = (environ) => /(?:^|\0)DSH_SESSION_ID=([A-Za-z0-9_.:-]{1,120})(?:\0|$)/.exec(String(environ ?? ''))?.[1] ?? null;

/**
 * Which wait for Go of a mission run is open (missions/wait.js), for the feed: `{waitId, waitTitle}`.
 * The id is the step and the time it was asked, so a second wait of the same run is another one
 * (gate/waits.mjs reads the same id from the run). A wait with a limit also says when it ends by
 * itself and how (`waitUntil`, `waitDefault`: `go` or `stop`), and how early its "ends soon" notice was asked, in minutes (`waitEarly`). A wait that was given an hour more says when (`waitMoreAt`). `{expired: true}` when the run ended because
 * nobody answered in time.
 */
export function waitOf(run) {
  if (run?.status === 'waiting' && run.wait?.stepId) {
    const step = (run.steps ?? []).find((item) => item?.id === run.wait.stepId);
    return {waitId: `${run.wait.stepId}@${run.wait.askedAt ?? ''}`.replace(/[^\w.:@-]/g, '_').slice(0, 160), ...(step?.title ? {waitTitle: safeTitle(step.title)} : {}), ...(typeof run.wait.until === 'string' && Number.isFinite(Date.parse(run.wait.until)) ? {waitUntil: new Date(run.wait.until).toISOString(), waitDefault: run.wait.defaultAnswer === 'go' ? 'go' : 'stop', ...(Number.isInteger(run.wait.earlyMinutes) && run.wait.earlyMinutes >= 1 ? {waitEarly: run.wait.earlyMinutes} : {}), ...(typeof run.wait.more?.at === 'string' && Number.isFinite(Date.parse(run.wait.more.at)) ? {waitMoreAt: new Date(run.wait.more.at).toISOString()} : {})} : {})};
  }
  return run?.status === 'cancelled' && (run.steps ?? []).some((step) => step?.go?.answer === 'expired') ? {expired: true} : {};
}

/** What the gate reads to tell a closed tab: only titles and states. */
export function feedView({pending = [], rows = [], runs = [], attention = [], reminders = [], ahead = [], at = new Date().toISOString(), runsFailed = false}) {
  const date = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
  return {
    // When this was read, on the clock the runs are dated with: the gate tells a run it
    // never read before only when the run was created after its previous reading.
    at,
    night: attention.filter((item) => item?.kind === 'night').slice(0, 3).map((item) => ({id: String(item.id).slice(0, 200), title: safeTitle(item.title), message: safeTitle(item.message)})),
    pending,
    // The reminders that are due (workbench/reminders.js), until the person says Done or Later.
    ...(reminders.length ? {reminders: reminders.slice(0, 20).map((item) => ({id: String(item.id).slice(0, 60), sessionId: item.sessionId, title: safeTitle(item.title), message: safeTitle(item.message), dueAt: item.dueAt}))} : {}),
    // The reminders to come: the gate keeps them (gate/reminders-kept.mjs) and tells one that
    // comes due while this dsh is not running. Their chat, title and time, never the note.
    ...(ahead.length ? {ahead: ahead.slice(0, 50).map((item) => ({id: String(item.id).slice(0, 60), sessionId: item.sessionId, title: safeTitle(item.title), dueAt: item.dueAt, ...(repeatOf(item) ? {repeat: item.repeat, zone: String(item.zone ?? '').slice(0, 64), anchor: String(item.anchor ?? '').slice(0, 40), ...(typeof item.skip === 'string' && item.skip ? {skip: item.skip.slice(0, 40)} : {})} : {})}))} : {}),
    running: rows.filter((row) => row.running && !row.parentSessionId && row.origin !== 'subagent').map((row) => ({id: row.sessionId, title: safeTitle(titleOf(row))})),
    // A quiet run (missions/model.js) is told to nobody: it still owns its session, which is no chat of the person.
    // The missions could not be read this time: `runs` is then empty because nothing is known, not because there are none.
    ...(runsFailed === true ? {runsFailed: true} : {}),
    runs: runs.filter((run) => !run?.quiet).map((run) => { const createdAt = date(run.createdAt), endedAt = date(run.finishedAt); return {id: run.id, name: safeTitle(run.name || 'Mission run'), status: run.status, ...(createdAt ? {createdAt} : {}), ...(endedAt ? {endedAt} : {}), ...waitOf(run)}; }),
  };
}

export function apply(ctx, config = {}) {
  const sc = ctx.sessionController;
  const store = createStore(config.storePath || join(process.env.DSH_HOME || join(homedir(),'.dsh'),'workbench','state.json'));
  const pending = new Map();
  const observe = (kind, request, next) => {
    const sessionId = request.agent?.session?.id;
    if (!sessionId) return next();
    const id = `${kind}:${sessionId}:${request.callId || randomUUID()}`;
    const item = {id,kind,sessionId,title:kind==='approval' ? `Approval needed: ${request.toolName}` : 'A question needs your answer',message:safeTitle(request.reason || request.questions?.map((q)=>q.question).join(' · ') || 'Open the session to review and answer.'),action:'open-session',revision:fingerprint({id,reason:request.reason,questions:request.questions}),updatedAt:new Date().toISOString()};
    pending.set(id,item);
    const remove=()=>pending.delete(id);
    request.signal?.addEventListener('abort',remove,{once:true});
    return Promise.resolve().then(next).finally(()=>{remove();request.signal?.removeEventListener('abort',remove);});
  };
  ctx.on?.('approval/request',(request,next)=>observe('approval',request,next));
  ctx.on?.('user-questions/request',(request,next)=>observe('question',request,next));
  ctx.effect?.(()=>()=>pending.clear(),'workbench: pending observers');

  const sessions = async(signal) => (await sc.list({},signal)).items ?? [];
  // Resume, once, the chats whose last turn the previous process cut. Mission
  // sessions are left to the mission's own recovery. HARNESS_RESUME_TURNS=0
  // turns this off.
  const resumeWindow = config.resumeWindowMs ?? 60*60_000;
  async function resumeCutTurns(signal) {
    const resumed = [];
    let owned = new Set();
    try { const state = await optional(ctx,'vertexMissions')?.state?.(); owned = new Set([...(state?.runs ?? []), ...(state?.archivedRuns ?? [])].flatMap((run)=>[run.sessionId,...(run.steps ?? []).flatMap((step)=>[step.sessionId,...(step.sessionIds ?? [])])]).filter(Boolean)); } catch { /* without missions, nothing is owned */ }
    const rows = (await sessions(signal)).filter((row)=>!row.blank && row.origin!=='subagent' && !row.running && !owned.has(row.sessionId) && Date.now()-new Date(row.updatedAt).getTime()<resumeWindow).slice(0,20);
    for (const row of rows) {
      try {
        const cut = cutTurn((await inspectSession(ctx, row.sessionId,signal)).events);
        if (!cut) continue;
        const key = `${cut.turn}:${cut.seq}`;
        const fresh = await store.change((data)=>{
          data.resumed ??= {};
          const prior = Object.hasOwn(data.resumed, row.sessionId) ? data.resumed[row.sessionId] : undefined;
          // Once per cut turn, and never twice in a row within half an hour: a crash loop must not become a prompt loop.
          // A note that was never accepted (the prompt failed, or the process stopped first) is sent again, three times at most.
          const retry = prior && prior.key===key && prior.sent===false && (prior.tries ?? 1)<3;
          if (prior && !retry && (prior.key===key || Date.now()-Date.parse(prior.at)<30*60_000)) return false;
          data.resumed[row.sessionId] = {key, at:new Date().toISOString(), sent:false, tries:retry ? (prior.tries ?? 1)+1 : 1};
          const ids = Object.keys(data.resumed); if (ids.length>500) for (const id of ids.slice(0,ids.length-500)) delete data.resumed[id];
          return true;
        });
        if (!fresh) continue;
        await sc.prompt({requestId:randomUUID(),sessionId:row.sessionId,mode:'queue',content:[{type:'text',text:RESUME_NOTE}]},signal);
        await store.change((data)=>{ const mark = data.resumed?.[row.sessionId]; if (mark?.key===key) mark.sent = true; });
        resumed.push(row.sessionId);
      } catch (error) { if (signal?.aborted) break; console.error(`[workbench] resume ${row.sessionId}: ${redact(error.message)}`); }
    }
    if (resumed.length) console.log(`[workbench] resumed ${resumed.length} chat(s) cut by the restart`);
    return resumed;
  }
  if ((config.resumeTurns ?? process.env.HARNESS_RESUME_TURNS) !== '0' && config.resumeTurns !== false) {
    const stop = new AbortController();
    const timer = setTimeout(()=>{ resumeCutTurns(stop.signal).catch((error)=>console.error(`[workbench] resume: ${redact(error.message)}`)); }, config.resumeDelayMs ?? 20_000);
    timer.unref?.();
    ctx.effect?.(()=>()=>{ clearTimeout(timer); stop.abort(); },'workbench: resume cut turns');
  }
  const workspaces = () => (optional(ctx,'workspaceRegistry')?.list?.() ?? []).map((item)=>({id:item.id,title:item.title,path:item.path}));
  async function localState(signal) {
    const data = await store.read();
    const everything = await sessions(signal);
    const rows = everything.filter((row)=>!row.blank && row.origin!=='subagent').slice(0,50);
    const attention = [...pending.values()];
    for (const row of rows) {
      const questions = row.projections?.values?.userQuestions?.active ?? [];
      for (const question of questions) {
        if (attention.some((item)=>item.kind==='question' && item.sessionId===row.sessionId)) continue;
        attention.push({id:`question:${row.sessionId}:${question.callId}`,kind:'question',title:`Question: ${titleOf(row)}`,message:safeTitle(question.questions?.map((q)=>q.question).join(' · ')),sessionId:row.sessionId,revision:fingerprint(question),updatedAt:new Date(row.updatedAt).toISOString(),action:'open-session'});
      }
    }
    // Inspect a bounded recent set. Never activate an agent simply to build
    // the inbox. Read the real durable turn-end reasons, not a guessed status.
    for (const row of rows.slice(0,20)) {
      if (row.running) continue;
      try {
        const info = await inspectSession(ctx, row.sessionId,signal);
        const end = info.events?.findLast((event)=>event.type==='turn/end');
        if (!end) continue;
        const reason=end.data?.reason?.kind;
        const kind=['error','aborted','interrupted'].includes(reason)?'interrupted':'completed';
        const item={id:`session:${row.sessionId}:${end.seq}`,kind,title:`${kind==='completed'?'Ready to review':'Needs recovery'}: ${titleOf(row)}`,message:kind==='completed'?'The session ended. Review its deliverables and verification evidence.':redact(end.data?.reason?.error?.message || `The last turn ended with ${reason}. Open it to inspect the last confirmed result.`),sessionId:row.sessionId,revision:fingerprint(end),updatedAt:new Date(end.time || row.updatedAt).toISOString(),action:'open-session',canAcknowledge:true};
        if(!Object.hasOwn(data.acknowledged,item.id)||data.acknowledged[item.id]!==item.revision) attention.push(item);
      } catch (error) { if(signal?.aborted) throw error; }
    }
    for (const capture of data.captures) if(capture.status==='failed') attention.push({id:`capture:${capture.id}`,kind:'capture',title:`Capture needs attention: ${capture.title}`,message:capture.error,sessionId:capture.sessionId,revision:fingerprint(capture),action:'open-session',updatedAt:capture.updatedAt});
    // How many reminders are due, for the count beside Today in the sidebar.
    const remindersDue=remindersView({rows:everything.filter((row)=>!row.blank&&row.origin!=='subagent'&&!row.parentSessionId).map((row)=>({id:row.sessionId,title:''})),reminders:remindersOf(data)}).due.length;
    return {remindersDue,templates:(data.templates??[]).map((item)=>({...item,blanks:templateBlanks(item.prompt),left:blanksLeft(item.prompt)})), attention, sessions:rows.map((row)=>({id:row.sessionId,steelId:steelIdFor(chatBrowser(row.sessionId)),title:safeTitle(titleOf(row)),running:row.running,updatedAt:row.updatedAt})), captures:data.captures.map(({digest,promptRequestId,...capture})=>capture).slice(0,100),options:{workspaces:workspaces(),maxFiles:4,maxFileBytes:8*1024*1024,maxTotalBytes:MAX_CAPTURE_BYTES},sources:SOURCES,coverage:{recentSessions:rows.length,inspectedSessions:Math.min(20,rows.length),pending:'Live requests plus durable question projections; decisions are made in their original session.'}};
  }
  async function capture(body,signal) {
    const input=validateCapture(body);
    const digest=fingerprint({...input,files:input.files.map(({data,...file})=>file)});
    const registry=optional(ctx,'workspaceRegistry');
    if(input.workspaceId && !registry?.get?.(input.workspaceId)) throw new InputError('The selected project is no longer available.',409);
    if(input.files.length && !optional(ctx,'fileUploads')?.uploadStream) throw new InputError('File upload service is unavailable on this host.',503);
    const prior=(await store.read()).captures.find((item)=>item.id===input.requestId);
    if(prior && prior.digest!==digest) throw new InputError('This capture identifier already belongs to different content.',409);
    if(prior?.status==='queued') return {capture:prior};
    const record=await store.change((data)=>{
      let current=data.captures.find((item)=>item.id===input.requestId);
      if(current && current.digest!==digest) throw new InputError('This capture identifier already belongs to different content.',409);
      if(!current){
        if(data.captures.length>=1000) throw new InputError('Capture history limit reached.');
        current={id:input.requestId,digest,title:input.title,workspaceId:input.workspaceId,sessionId:randomUUID(),status:'prepared',files:input.files.map(({data,...file})=>file),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
        data.captures.unshift(current);
      }
      return structuredClone(current);
    });
    try {
      const created=await sc.create({sessionId:record.sessionId,...input.workspaceId?{workspaceId:input.workspaceId}:{}});
      record.sessionId=created.sessionId;
      await store.change((data)=>Object.assign(data.captures.find((item)=>item.id===record.id),{sessionId:record.sessionId}));
      await sc.rename({sessionId:record.sessionId,title:input.title});
      const content=[{type:'text',text:[input.text,input.url?`Source URL: ${input.url}`:'',input.files.some((file)=>/\.(mp3|m4a|wav|ogg|webm)$/i.test(file.name))?'An audio file is attached. Use an available transcription tool; if none is available, explain that before interpreting its contents.':''].filter(Boolean).join('\n\n') || 'Inspect the attached files and explain the useful next step.'}];
      for(const file of input.files){
        const receipt=await optional(ctx,'fileUploads').uploadStream({sessionId:record.sessionId,name:file.name,data:(async function*(){yield Buffer.from(file.data,'base64');})(),signal});
        content.push({type:'file',receiptId:receipt.receiptId});
      }
      await sc.prompt({requestId:record.id,sessionId:record.sessionId,mode:'queue',content},signal);
      return await store.change((data)=>{const item=data.captures.find((item)=>item.id===record.id);Object.assign(item,{status:'queued',error:null,updatedAt:new Date().toISOString()});return {capture:structuredClone(item)};});
    } catch(error) {
      await store.change((data)=>{const item=data.captures.find((item)=>item.id===record.id);Object.assign(item,{status:'failed',error:redact(error.message).slice(0,500),updatedAt:new Date().toISOString()});});
      throw error;
    }
  }
  // One in-flight admission per id, plus dsh's durable prompt request identity.
  const admissions=new Map();
  // A start asked twice with the same id (a retried call) opens one chat.
  const started=new Map();
  function route(path,methods,handler,max=64*1024){ctx.connection.fetch.register({path,methods,requestBody:'buffered',fetch:async(request)=>{try{
    const body=request.method==='POST'?await readBody(request,max):null;
    return response(await handler(body,request));
  }catch(error){return response({error:error.status?error.message:redact(error.message || 'Workbench operation failed.')},error.status || 500);}}});}
  // The sub-agents of a chat, two levels deep.
  async function family(parentId,signal){
    const rows=await sessions(signal);const out=[];
    const add=(id,depth)=>{for(const row of rows)if(row.parentSessionId===id&&!out.some((child)=>child.id===row.sessionId)){out.push({id:row.sessionId,parentId:id,depth,title:safeTitle(titleOf(row)),running:row.running,updatedAt:row.updatedAt});if(depth<2)add(row.sessionId,depth+1);}};
    add(parentId,1);return out.slice(0,50);
  }
  route('/api/workbench/children',['GET'],async(_body,request)=>({children:await family(bounded(new URL(request.url).searchParams.get('sessionId'),'Session',160),request.signal)}));
  // What a closed tab should hear about, read by the gate for web push: what
  // waits for the person, the chats with a turn running, the mission runs.
  const waiting=async(signal,rows)=>{
    const items=[...pending.values()];
    for(const row of rows ?? await sessions(signal))for(const question of row.projections?.values?.userQuestions?.active ?? []){
      if(items.some((item)=>item.kind==='question'&&item.sessionId===row.sessionId))continue;
      items.push({id:`question:${row.sessionId}:${question.callId}`,kind:'question',sessionId:row.sessionId,title:`Question: ${safeTitle(titleOf(row))}`,message:safeTitle(question.questions?.map((q)=>q.question).join(' · '))});
    }
    return items.map(({id,kind,sessionId,title,message})=>({id,kind,sessionId,title,message}));
  };
  // The person's reminders on their chats (workbench/reminders.js). An
  // archived chat keeps its reminder: it was asked for.
  const mine=(rows)=>rows.filter((row)=>!row.blank&&row.origin!=='subagent'&&!row.parentSessionId);
  const reminders=async(signal,rows,zone)=>remindersView({rows:mine(rows ?? await sessions(signal)).map((row)=>({id:row.sessionId,title:safeTitle(titleOf(row))})),reminders:remindersOf(await store.read()),zone});
  // `zone` is the zone of the device that asks: a series on other clocks names its own ("then every Tuesday at 09:00 (Europe/Paris time)").
  // With `week=1`, the next 7 days too, grouped by day on the clocks of the zone the device named (`weekView`).
  route('/api/workbench/reminders',['GET'],async(_body,request)=>{
    const params=new URL(request.url).searchParams,zone=params.get('zone')??undefined;
    if(params.get('week')!=='1')return reminders(request.signal,undefined,zone);
    const rows=await sessions(request.signal);
    return {...await reminders(request.signal,rows,zone),week:weekView({rows:mine(rows).map((row)=>({id:row.sessionId,title:safeTitle(titleOf(row))})),reminders:remindersOf(await store.read()),zone})};
  });
  route('/api/workbench/feed',['GET'],async(_body,request)=>{
    // Dated before the runs are read: a run created during this reading is then either in it or newer than it.
    const at=new Date().toISOString();
    const rows=await sessions(request.signal);
    let runs=[],attention=[],runsFailed=false;
    try{const missions=await optional(ctx,'vertexMissions')?.state?.();runs=missions?.runs ?? [];attention=missions?.attention ?? [];}catch{runsFailed=true;/* the missions are there and could not be read: the feed says so */}
    const owned=new Set(runs.flatMap((run)=>[run.sessionId,...(run.steps ?? []).flatMap((step)=>[step.sessionId,...(step.sessionIds ?? [])])]).filter(Boolean));
    const reminded=await reminders(request.signal,rows);
    return feedView({pending:await waiting(request.signal,rows),rows:rows.filter((row)=>!owned.has(row.sessionId)),runs,attention,reminders:dueNotices(reminded),ahead:aheadNotices(reminded,remindersOf(await store.read())),at,runsFailed});
  });
  // What waits for a person right now: approvals and questions. Read every
  // few seconds by open pages, so it never inspects a session history.
  route('/api/workbench/pending',['GET'],async(_body,request)=>{const rows=await sessions(request.signal);return {pending:await waiting(request.signal,rows),reminders:dueNotices(await reminders(request.signal,rows))};});
  route('/api/workbench/state',['GET'],(_body,request)=>localState(request.signal));
  route('/api/workbench/context',['GET'],async(_body,request)=>{
    const sessionId=bounded(new URL(request.url).searchParams.get('sessionId'),'Session',160);
    const row=(await sessions(request.signal)).find((row)=>row.sessionId===sessionId);
    if(!row)throw new InputError('Session not found.',404);
    return contextSnapshot({sessionId,session:optional(ctx,'sessions')?.get?.(sessionId),inspection:await inspectSession(ctx, sessionId,request.signal)});
  });
  route('/api/workbench/capture',['POST'],async(body,request)=>{
    const input=validateCapture(body);const digest=fingerprint({...input,files:input.files.map(({data,...file})=>file)});
    const prior=admissions.get(input.requestId);if(prior){if(prior.digest!==digest)throw new InputError('Capture identifier conflicts with an in-flight request.',409);return prior.promise;}
    const promise=capture(body,AbortSignal.timeout(60_000)).finally(()=>admissions.delete(input.requestId));
    admissions.set(input.requestId,{digest,promise});return promise;
  },18*1024*1024);
  // For the gate's limits per chat (gate/guard.mjs): this dsh runs as the same
  // user as its commands, so it can say which chat a process belongs to and
  // lower a priority, which root in the container may not.
  route('/api/workbench/processes',['POST'],async(body)=>{
    const ids=(list)=>(Array.isArray(list)?list:[]).filter((pid)=>Number.isInteger(pid)&&pid>1).slice(0,400);
    const sessions={};
    for(const pid of ids(body.pids)){const id=chatOfProcess(await readFile(`/proc/${pid}/environ`,'latin1').catch(()=>''));if(id)sessions[pid]=id;}
    let slowed=0;
    for(const pid of ids(body.slow)){try{if(chatOfProcess(await readFile(`/proc/${pid}/environ`,'latin1'))){setPriority(pid,15);slowed++;}}catch{/* gone, or not a command of a chat */}}
    return {sessions,slowed};
  });
  // The door for a caller outside the browser (gate/mcp.mjs): list chats,
  // start one with a prompt, send a prompt, read where a chat stands.
  route('/api/workbench/remote',['POST'],async(body,request)=>{
    const rows=async()=>(await sessions(request.signal)).filter((row)=>row.origin!=='subagent');
    const find=async(id)=>{const sessionId=bounded(id,'Session',160);const row=(await rows()).find((row)=>row.sessionId===sessionId);if(!row)throw new InputError('Session not found.',404);return row;};
    if(body.action==='sessions.list'){
      const spaces=workspaces();
      return {sessions:(await rows()).filter((row)=>!row.blank).slice(0,40).map((row)=>({sessionId:row.sessionId,title:safeTitle(titleOf(row)),running:Boolean(row.running),updatedAt:new Date(row.updatedAt).toISOString(),workspace:spaces.find((space)=>space.path===row.cwd)?.title??null})),workspaces:spaces.map(({id,title})=>({id,title}))};
    }
    if(body.action==='session.start'){
      if(!/^[A-Za-z0-9_-]{16,80}$/.test(body.requestId||''))throw new InputError('A requestId is required.');
      const text=bounded(body.prompt,'Prompt',20000),title=bounded(body.title||text.split('\n')[0].slice(0,80),'Title',160);
      let workspaceId='';
      if(body.workspace){const want=String(body.workspace).toLowerCase();const space=workspaces().find((item)=>item.id===body.workspace||String(item.title).toLowerCase()===want);if(!space)throw new InputError('Workspace not found. Use one named by list_sessions.',404);workspaceId=space.id;}
      const prior=started.get(body.requestId);if(prior)return prior;
      const promise=(async()=>{
        const created=await sc.create({sessionId:randomUUID(),...workspaceId?{workspaceId}:{}});
        await sc.rename({sessionId:created.sessionId,title});
        await sc.prompt({requestId:body.requestId,sessionId:created.sessionId,mode:'queue',content:[{type:'text',text}]},request.signal);
        return {sessionId:created.sessionId,title};
      })();
      started.set(body.requestId,promise);promise.catch(()=>started.delete(body.requestId));if(started.size>200)started.delete(started.keys().next().value);
      return promise;
    }
    if(body.action==='session.send'){
      const row=await find(body.sessionId),text=bounded(body.prompt,'Prompt',20000);
      await sc.prompt({requestId:randomUUID(),sessionId:row.sessionId,mode:'queue',content:[{type:'text',text}]},request.signal);
      return {sent:row.sessionId,queuedBehindRunningTurn:Boolean(row.running)};
    }
    if(body.action==='session.read'){
      const row=await find(body.sessionId);
      return remoteView({row,events:row.blank?[]:(await inspectSession(ctx, row.sessionId,request.signal)).events});
    }
    throw new InputError('Unknown remote action.');
  });
  // Search across this person's own chats (Cmd+K): titles and message text.
  // This dsh only lists its owner's chats, so nothing else can be found.
  const chatSearch=createChatSearch({list:sessions,inspect:(id,signal)=>inspectSession(ctx, id,signal),titleOf:(row)=>safeTitle(titleOf(row)),tagsOf:async()=>marksOf(await store.read()).tags});
  route('/api/workbench/search',['GET'],(_body,request)=>chatSearch.search(new URL(request.url).searchParams.get('q')??'',request.signal));
  // A chat as a Markdown file. Reading only: the page saves it as a download.
  route('/api/workbench/export',['GET'],async(_body,request)=>{
    const sessionId=bounded(new URL(request.url).searchParams.get('sessionId'),'Session',160);
    const row=(await sessions(request.signal)).find((row)=>row.sessionId===sessionId);
    if(!row)throw new InputError('Session not found.',404);
    const title=safeTitle(titleOf(row));
    const events=row.blank?[]:(await inspectSession(ctx, sessionId,request.signal)).events??[];
    return {filename:markdownFilename(title,events.find((event)=>event.time)?.time??row.updatedAt),markdown:chatMarkdown({title,sessionId,events,updatedAt:row.updatedAt})};
  });
  // The person's own chats with their pins and tags, for Today. The marks are
  // in this person's store; dsh's session records are not touched.
  const ownChats=async(signal)=>(await sessions(signal)).filter((row)=>!row.blank&&row.origin!=='subagent'&&!row.parentSessionId);
  // An archived chat (dsh's own archive, the one of the sidebar) keeps its
  // marks and leaves the lists of Today until it is restored.
  const archivedIds=()=>new Set(optional(ctx,'workspaceRegistry')?.archivedSessionIds??[]);
  const listedChats=async(signal)=>{const archived=archivedIds();return (await ownChats(signal)).filter((row)=>!archived.has(row.sessionId));};
  route('/api/workbench/chats',['GET'],async(_body,request)=>{const data=await store.read();return chatsView({rows:(await listedChats(request.signal)).map((row)=>({id:row.sessionId,title:safeTitle(titleOf(row)),running:row.running,updatedAt:row.updatedAt})),marks:marksOf(data),drafts:draftIds(data)});});
  // What the person typed in a chat and did not send (workbench/drafts.js),
  // so it comes back on another device. A new chat that is still empty holds
  // a draft too; a sub-agent's chat never does.
  const draftChats=async(signal)=>new Set((await sessions(signal)).filter((row)=>row.origin!=='subagent'&&!row.parentSessionId).map((row)=>row.sessionId));
  route('/api/workbench/draft',['GET','POST'],async(body,request)=>{
    const known=await draftChats(request.signal);
    if(body)return store.change((data)=>saveDraft(data,body,{known}));
    const sessionId=bounded(new URL(request.url).searchParams.get('sessionId'),'Session',160);
    if(!known.has(sessionId))throw new InputError('That chat is not one of yours.',404);
    return {draft:readDraft(await store.read(),sessionId)};
  },128*1024);
  // The answers the person marked, over all their chats, the latest first.
  route('/api/workbench/bookmarks',['GET'],async(_body,request)=>bookmarksView({rows:(await listedChats(request.signal)).map((row)=>({id:row.sessionId,title:safeTitle(titleOf(row))})),bookmarks:bookmarksOf(await store.read())}));
  // All the bookmarks as one Markdown file, each with the whole answer read
  // from its chat. Reading only: the page saves it as a download.
  route('/api/workbench/bookmarks/export',['GET'],async(_body,request)=>{
    const {bookmarks:list}=bookmarksView({rows:(await listedChats(request.signal)).map((row)=>({id:row.sessionId,title:safeTitle(titleOf(row))})),bookmarks:bookmarksOf(await store.read())});
    const answers=new Map();
    for(const sessionId of new Set(list.map((item)=>item.sessionId))){
      // A chat that cannot be read now keeps its bookmarks in the file, by their first words.
      let events=[];try{events=(await inspectSession(ctx, sessionId,request.signal)).events??[];}catch(error){if(request.signal?.aborted)throw error;}
      for(const item of list)if(item.sessionId===sessionId){const answer=answerOf(events,item.messageId);if(answer)answers.set(`${sessionId}/${item.messageId}`,answer);}
    }
    return {filename:bookmarksFilename(),count:list.length,markdown:bookmarksMarkdown({list,answers})};
  });
  // What was done, day by day: titles and states only, never message text.
  const journal=createJournal({list:sessions,inspect:(id,signal)=>inspectSession(ctx, id,signal),titleOf:(row)=>safeTitle(titleOf(row)),missionRuns:async()=>{const state=await optional(ctx,'vertexMissions')?.state?.();return [...(state?.runs ?? []),...(state?.archivedRuns ?? [])];}});
  route('/api/workbench/journal',['GET'],(_body,request)=>{const asked=new URL(request.url).searchParams;return journal.read(asked.get('offset'),request.signal,asked.get('zone'));});
  route('/api/workbench/act',['POST'],async(body,request)=>{
    // Several chats at once, selected in the list of Today. Each chat is
    // settled on its own, and the answer says which were done and which not.
    if(body.action==='chats.tag'){
      const known=new Set((await ownChats(request.signal)).map((row)=>row.sessionId));
      return store.change((data)=>tagChats(data,body,{known}));
    }
    // Archive is dsh's own, as in the sidebar: the chat is hidden, nothing is
    // erased, and it can be restored. A chat that still runs is stopped
    // first. dsh has no way to delete a chat, so there is none here either.
    if(body.action==='chats.archive'){
      const ids=chatIds(body.sessionIds),registry=optional(ctx,'workspaceRegistry');
      if(typeof registry?.archiveSession!=='function'||typeof registry?.unarchiveSession!=='function')throw new InputError('Archiving is not available on this host.',503);
      const known=new Set((await ownChats(request.signal)).map((row)=>row.sessionId)),archived=archivedIds();
      const done=[],failed=[];
      for(const id of ids){
        if(!known.has(id)&&!(body.restore&&archived.has(id))){failed.push({id,reason:'It is not one of your chats.'});continue;}
        try{if(body.restore)await registry.unarchiveSession(id);else await registry.archiveSession(id,{stopActivity:true});done.push(id);}
        catch(error){failed.push({id,reason:redact(error?.message||'It could not be changed.').slice(0,200)});}
      }
      return {restored:Boolean(body.restore),done,failed};
    }
    if(['chat.pin','chat.unpin','chat.tags'].includes(body.action)){
      const known=new Set((await ownChats(request.signal)).map((row)=>row.sessionId));
      return store.change((data)=>changeMarks(data,body,{known}));
    }
    // A bookmark on one answer of a chat. The answer is read from the chat
    // itself, so only a message that is there can be marked.
    if(['bookmark.add','bookmark.remove','bookmark.note'].includes(body.action)){
      const known=new Set((await ownChats(request.signal)).map((row)=>row.sessionId));
      const events=body.action==='bookmark.add'&&typeof body.sessionId==='string'&&known.has(body.sessionId)?(await inspectSession(ctx, body.sessionId,request.signal)).events??[]:[];
      return store.change((data)=>changeBookmarks(data,body,{known,events}));
    }
    // "Remind me of this": set on one of the person's chats, moved to later, or ended.
    if(REMINDER_ACTIONS.includes(body.action)){
      const known=new Set((await ownChats(request.signal)).map((row)=>row.sessionId));
      return store.change((data)=>changeReminders(data,body,{known}));
    }
    // A template with blanks, filled with what the person typed for each.
    if(body.action==='template.fill'){
      const template=((await store.read()).templates??[]).find((item)=>item.id===body.id);
      if(!template)throw new InputError('Template not found.',404);
      return {text:fillTemplate(template.prompt,body.values),left:blanksLeft(template.prompt)};
    }
    if(body.action==='handoff'){
      const sessionId=bounded(body.sessionId,'Session',160);
      const row=(await sessions(request.signal)).find((row)=>row.sessionId===sessionId);
      if(!row)throw new InputError('Session not found.',404);
      if(row.blank)throw new InputError('This chat has nothing to hand off yet.');
      const title=safeTitle(titleOf(row));
      // Only the text: the page opens the new chat itself, in the same
      // workspace, so it is a chat like any other New session.
      return {title,text:handoffText({title,sessionId,events:(await inspectSession(ctx, sessionId,request.signal)).events})};
    }
    // The text of a chat, for the person to review before making a link.
    if(body.action==='share.text'){
      const sessionId=bounded(body.sessionId,'Session',160);
      const row=(await sessions(request.signal)).find((row)=>row.sessionId===sessionId);
      if(!row)throw new InputError('Session not found.',404);
      const text=shareText({events:(await inspectSession(ctx, sessionId,request.signal)).events});
      if(!text)throw new InputError('This chat has nothing to share yet.');
      return {title:safeTitle(titleOf(row)),text};
    }
    // "Start a fix" on an Inbox item: the instruction goes to the chat that
    // owns the work, queued behind whatever it is doing.
    if(body.action==='fix'){
      const sessionId=bounded(body.sessionId,'Session',160),text=bounded(body.text,'Instruction',4000);
      if(!(await sessions(request.signal)).some((row)=>row.sessionId===sessionId))throw new InputError('That chat is not one of yours.',404);
      await sc.prompt({requestId:randomUUID(),sessionId,mode:'queue',content:[{type:'text',text}]},request.signal);
      return {sent:sessionId};
    }
    if(body.action==='child.stop'){
      const sessionId=bounded(body.sessionId,'Session',160),parentId=bounded(body.parentId,'Parent session',160);
      if(!(await family(parentId,request.signal)).some((child)=>child.id===sessionId))throw new InputError('This is not a sub-agent of that chat.',404);
      await sc.cancel({sessionId});
      return {stopped:sessionId};
    }
    if(body.action==='template.save'){
      const template={name:bounded(body.name,'Name',80),prompt:bounded(body.prompt,'First prompt',8000),environmentId:bounded(body.environmentId,'Environment',200,false),capabilityProfileId:bounded(body.capabilityProfileId,'Capability profile',200,false)};
      return store.change((data)=>{data.templates??=[];const prior=body.id?data.templates.find((item)=>item.id===body.id):null;if(body.id&&!prior)throw new InputError('Template not found.',404);if(!prior&&data.templates.length>=50)throw new InputError('Keep at most 50 templates.');const next={id:prior?.id??randomUUID(),...template,updatedAt:new Date().toISOString()};data.templates=[...data.templates.filter((item)=>item.id!==next.id),next].sort((a,b)=>a.name.localeCompare(b.name));return {template:next};});
    }
    if(body.action==='template.delete')return store.change((data)=>{const before=(data.templates??[]).length;data.templates=(data.templates??[]).filter((item)=>item.id!==body.id);if(data.templates.length===before)throw new InputError('Template not found.',404);return {deleted:body.id};});
    if(body.action!=='acknowledge')throw new InputError('Unknown workbench action.');
    const state=await localState(request.signal);const item=state.attention.find((item)=>item.id===body.id);
    if(!item || item.revision!==body.revision)throw new InputError('This item changed. Refresh before marking it reviewed.',409);
    if(!item.canAcknowledge)throw new InputError('Resolve this item in its original session or tool.',409);
    await store.change((data)=>{data.acknowledged[item.id]=item.revision;if(Object.keys(data.acknowledged).length>2000)data.acknowledged=Object.fromEntries(Object.entries(data.acknowledged).slice(-2000));});
    return {acknowledged:item.id};
  });
}
