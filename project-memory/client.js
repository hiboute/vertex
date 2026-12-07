window.__ModuleLoader__.load({
  id: '@local/project-memory',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const {useState, useEffect, useCallback} = React;
    let createRoot = null;
    try { createRoot = require('react-dom/client').createRoot; } catch { /* Delete project then asks for a reload */ }
    const BASE = '/api/project-memory';
    const CSS = '.vkm{height:100%;overflow:auto;color:var(--dsw-alias-text-primary,#dedee3);background:var(--dsw-alias-background-primary,#141417)}.vkm *{box-sizing:border-box}.vkm-wrap{max-width:1080px;margin:auto;padding:28px 24px 60px}.vkm h1{font-size:25px;margin:0}.vkm h2{font-size:18px;margin:0 0 12px}.vkm h3{font-size:15px;margin:0 0 8px}.vkm p{line-height:1.5}.vkm-sub,.vkm-meta{color:var(--dsw-alias-text-secondary,#aaa);font-size:13px}.vkm-head,.vkm-bar,.vkm-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.vkm-head{justify-content:space-between;margin-bottom:24px}.vkm-bar{margin:16px 0}.vkm input,.vkm textarea,.vkm select{background:var(--dsw-alias-background-secondary,#222228);color:inherit;border:1px solid var(--dsw-alias-border-primary,#45454f);border-radius:7px;padding:9px;font:inherit;max-width:100%}.vkm input:not([type=checkbox]),.vkm textarea,.vkm select{width:100%}.vkm textarea{min-height:110px;resize:vertical}.vkm label{display:grid;gap:5px;font-size:13px}.vkm button,.vkm a.vkm-button{font:inherit;font-size:13px;color:inherit;background:var(--dsw-alias-background-secondary,#27272e);border:1px solid var(--dsw-alias-border-primary,#45454f);border-radius:7px;padding:8px 12px;cursor:pointer;text-decoration:none}.vkm button:hover{filter:brightness(1.15)}.vkm button:disabled{opacity:.5;cursor:default}.vkm button[aria-pressed=true],.vkm .vkm-primary{background:var(--dsw-alias-text-primary,#ddd);color:var(--dsw-alias-background-primary,#141417)}.vkm .vkm-danger{color:#ffb0a5}.vkm .vkm-inline{display:flex;align-items:center;gap:8px}.vkm .vkm-inline input{width:auto}.vkm select.vkm-project{width:auto;min-width:220px;max-width:100%}.vkm-search{flex:1;min-width:150px}.vkm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:14px}.vkm-card,.vkm-form,.vkm-notice{border:1px solid var(--dsw-alias-border-primary,#393943);border-radius:10px;padding:17px;background:var(--dsw-alias-background-secondary,#1e1e24)}.vkm-card p{white-space:pre-wrap;font-size:14px;overflow-wrap:anywhere}.vkm-card .vkm-actions{margin-top:15px}.vkm-badge{display:inline-block;font-size:11px;padding:3px 7px;border-radius:5px;background:var(--dsw-alias-background-tertiary,#34343d);margin:0 5px 6px 0}.vkm-badge.warn{color:#ffce85}.vkm-card.vkm-found{outline:2px solid #4d6bfe;outline-offset:2px}.vkm-form{margin:15px 0;display:grid;gap:13px}.vkm-fields{display:grid;grid-template-columns:1fr 1fr;gap:12px}.vkm-notice{margin:12px 0}.vkm-notice.error{border-color:#b95a56;color:#ffb0a5}.vkm-empty{padding:40px 15px;text-align:center;color:var(--dsw-alias-text-secondary,#aaa)}.vkm-source{overflow-wrap:anywhere;font-size:12px;color:var(--dsw-alias-text-secondary,#aaa);margin-top:10px}.vkm-source a{color:inherit}.vkm ul{padding-left:20px}.vkm li{margin-bottom:10px}.vkm details{margin-top:12px}.vkm summary{cursor:pointer;font-size:13px}.vkm-transfer{display:grid;gap:16px}.vkm-checklist{display:grid;gap:8px;max-height:230px;overflow:auto;padding:6px 0}.vkm-listitem{border-top:1px solid var(--dsw-alias-border-primary,#393943);padding:12px 0}.vkm-listitem:first-child{border:0}.vkm-version{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:9px 0}.vkm-grow{flex:1}.vkm small{font-size:12px}.vkm input:focus,.vkm textarea:focus,.vkm select:focus,.vkm button:focus-visible{outline:2px solid var(--dsw-alias-text-primary,#ddd);outline-offset:2px}@media(max-width:600px){.vkm-wrap{padding:18px 13px 45px}.vkm-fields{grid-template-columns:1fr}.vkm-head{align-items:flex-start}.vkm-grid{grid-template-columns:1fr}.vkm button{min-height:40px}.vkm select.vkm-project{width:100%}}';
    async function request(path, input) {
      const response = await fetch(BASE + path, {credentials: 'same-origin', cache: 'no-store', ...(input ? {method: 'POST', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(input)} : {})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Request failed.');
      return data;
    }
    const button = (label, onClick, props = {}) => h('button', {type: 'button', onClick, ...props}, label);
    const field = (label, props, tag = 'input') => h('label', null, label, h(tag, props));
    const when = (value) => value ? new Date(value).toLocaleString() : 'Not verified';
    const saveFile = (name, data, type = 'application/json') => {
      const url = URL.createObjectURL(new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], {type}));
      const a = document.createElement('a'); a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    function Source({source, openSession}) {
      if (!source) return null;
      return h('div', {className: 'vkm-source'},
        'Source: ', source.type === 'url' ? h('a', {href: source.value, target: '_blank', rel: 'noopener noreferrer'}, source.value) : source.value,
        source.sessionId ? button('Open session', () => openSession(source.sessionId)) : null);
    }
    function ProjectForm({workspaces, onSave, onCancel, busy}) {
      const [name, setName] = useState('');
      const [root, setRoot] = useState('');
      return h('form', {className: 'vkm-form', onSubmit: (e) => {e.preventDefault(); onSave({action: 'project.create', name, root});}},
        h('h2', null, 'Add a project'),
        h('p', {className: 'vkm-sub'}, 'Git worktrees from the same repository share project memory. Files and notes stay in your own harness profile.'),
        workspaces.length ? h('div', {className: 'vkm-actions'}, workspaces.slice(0, 8).map((w) => button(w.name, () => {setRoot(w.root); setName(w.name);}, {key: w.id}))) : null,
        h('div', {className: 'vkm-fields'}, field('Project name', {value: name, onChange: (e) => setName(e.target.value), maxLength: 120, required: true, placeholder: 'Vertex Harness'}), field('Absolute project folder', {value: root, onChange: (e) => setRoot(e.target.value), required: true, placeholder: '/home/me/repos/vertex-harness'})),
        h('div', {className: 'vkm-actions'}, h('button', {type: 'submit', disabled: busy, className: 'vkm-primary'}, 'Add project'), button('Cancel', onCancel)));
    }
    function MemoryForm({initial, onSave, onCancel, busy}) {
      const [value, setValue] = useState(initial ? {...initial, expiresAt: initial.expiresAt ? initial.expiresAt.slice(0, 10) : ''} : {title: '', text: '', kind: 'decision', source: {type: 'note', value: ''}, expiresAt: '', sessionId: '', taskId: '', revisionBound: false});
      const [propose, setPropose] = useState(true);
      const change = (key, x) => setValue((v) => ({...v, [key]: x}));
      return h('form', {className: 'vkm-form', onSubmit: (e) => {e.preventDefault(); onSave({action: initial ? 'memory.correct' : propose ? 'memory.propose' : 'memory.create', ...(initial ? {id: initial.id, revision: initial.revision} : {}), memory: value});}},
        h('h2', null, initial ? 'Correct memory' : 'Record project memory'),
        field('Title', {value: value.title, onChange: (e) => change('title', e.target.value), required: true, maxLength: 160, placeholder: 'Deployments follow main'}),
        field('Decision, constraint, procedure, question or lesson', {value: value.text, onChange: (e) => change('text', e.target.value), required: true, maxLength: 8000, placeholder: 'Record the specific fact and enough context to apply it correctly.'}, 'textarea'),
        h('div', {className: 'vkm-fields'},
          h('label', null, 'Kind', h('select', {value: value.kind, onChange: (e) => change('kind', e.target.value)}, ['decision', 'constraint', 'procedure', 'question', 'lesson'].map((k) => h('option', {key: k, value: k}, k)))),
          field('Recheck after', {type: 'date', value: value.expiresAt, onChange: (e) => change('expiresAt', e.target.value)})),
        h('div', {className: 'vkm-fields'},
          h('label', null, 'Source type', h('select', {value: value.source.type, onChange: (e) => change('source', {...value.source, type: e.target.value})}, ['note', 'file', 'url', 'session', 'vault'].map((k) => h('option', {key: k, value: k}, k === 'vault' ? 'vault note' : k)))),
          field(value.source.type === 'file' ? 'File relative to project' : 'Source or citation', {value: value.source.value, onChange: (e) => change('source', {...value.source, value: e.target.value}), required: true, maxLength: 2000, placeholder: value.source.type === 'file' ? 'README.md' : value.source.type === 'vault' ? 'infra:projects/harness.md' : 'Where this was established'})),
        h('details', null, h('summary', null, 'Session and revision tracking'),
          h('div', {className: 'vkm-fields'}, field('Session (optional)', {list: 'vx-sessions', placeholder: 'Pick a recent session, or paste its id', value: value.sessionId || '', onChange: (e) => {change('sessionId', e.target.value); change('source', {...value.source, sessionId: e.target.value || undefined});}}), field('Task ID (optional)', {value: value.taskId || '', onChange: (e) => change('taskId', e.target.value)})),
          h('label', {className: 'vkm-inline'}, h('input', {type: 'checkbox', checked: value.revisionBound, onChange: (e) => change('revisionBound', e.target.checked)}), 'Recheck whenever the repository revision changes')),
        !initial ? h('label', {className: 'vkm-inline'}, h('input', {type: 'checkbox', checked: propose, onChange: (e) => setPropose(e.target.checked)}), 'Propose for review before agents use it') : h('p', {className: 'vkm-sub'}, 'Corrections return to review. The previous verification no longer applies.'),
        h('div', {className: 'vkm-actions'}, h('button', {type: 'submit', disabled: busy, className: 'vkm-primary'}, initial ? 'Save correction' : propose ? 'Propose memory' : 'Save verified memory'), button('Cancel', onCancel)));
    }
    function ArtifactForm({initial, onSave, onCancel, busy}) {
      const [value, setValue] = useState({title: initial?.title || '', description: initial?.description || '', kind: initial?.kind || 'report', path: '', sessionId: initial?.sessionId || '', taskId: initial?.taskId || ''});
      const change = (key, x) => setValue((v) => ({...v, [key]: x}));
      return h('form', {className: 'vkm-form', onSubmit: (e) => {e.preventDefault(); onSave({action: 'artifact.capture', artifact: {...value, source: {type: 'file', value: value.path, ...(value.sessionId ? {sessionId: value.sessionId} : {})}, ...(initial ? {id: initial.id, revision: initial.revision} : {})}});}},
        h('h2', null, initial ? 'Capture a new version' : 'Add evidence artifact'),
        h('p', {className: 'vkm-sub'}, 'A private, immutable copy is captured from this project. The original file remains unchanged. Maximum 8 MiB; redact credentials first.'),
        h('div', {className: 'vkm-fields'}, field('Title', {value: value.title, onChange: (e) => change('title', e.target.value), required: true, maxLength: 160}), field('File relative to project', {value: value.path, onChange: (e) => change('path', e.target.value), required: true, placeholder: 'reports/checks.md'})),
        field('What this evidence establishes', {value: value.description, onChange: (e) => change('description', e.target.value), maxLength: 4000}, 'textarea'),
        h('div', {className: 'vkm-fields'}, h('label', null, 'Kind', h('select', {value: value.kind, onChange: (e) => change('kind', e.target.value)}, ['report', 'screenshot', 'download', 'patch', 'evidence', 'file'].map((k) => h('option', {key: k, value: k}, k)))), field('Session ID (optional)', {value: value.sessionId, onChange: (e) => change('sessionId', e.target.value)})),
        field('Task ID (optional)', {value: value.taskId, onChange: (e) => change('taskId', e.target.value)}),
        h('div', {className: 'vkm-actions'}, h('button', {type: 'submit', disabled: busy, className: 'vkm-primary'}, 'Capture evidence'), button('Cancel', onCancel)));
    }
    function MemoryCard({memory: m, onAct, onEdit, openSession, busy, found}) {
      return h('article', {className: 'vkm-card' + (found ? ' vkm-found' : ''), id: 'vkm-' + m.id},
        h('span', {className: 'vkm-badge'}, m.kind),
        h('span', {className: 'vkm-badge' + (m.stale || m.status === 'proposed' ? ' warn' : '')}, m.stale ? (m.blocked === false ? 'Possibly out of date' : 'Needs rechecking') : m.status),
        m.pinned ? h('span', {className: 'vkm-badge'}, 'Pinned') : null,
        h('h3', null, m.title), h('p', null, m.text),
        h(Source, {source: m.source, openSession}),
        h('div', {className: 'vkm-meta'}, 'Verified: ' + when(m.verifiedAt), m.expiresAt ? ' \u00b7 Recheck ' + when(m.expiresAt) : ''),
        m.taskManifest ? h('details', null, h('summary', null, 'Imported task requirements'),
          m.taskManifest.environment ? h('p', {className: 'vkm-meta'}, 'Environment: ' + m.taskManifest.environment.name + (m.taskManifest.environment.reference ? ' (' + m.taskManifest.environment.reference + ')' : '') + '. Requirements: ' + m.taskManifest.environment.requirements.join(', ')) : null,
          m.taskManifest.workflow ? h('p', {className: 'vkm-meta'}, 'Workflow: ' + m.taskManifest.workflow.id + ' version ' + m.taskManifest.workflow.version) : null) : null,
        m.stale ? h('p', {className: 'vkm-meta'}, m.staleReasons.join('; ') + (m.blocked === false ? '. Chats still get it, marked as possibly out of date. Is it still true?' : '. Chats do not get it until it is confirmed.')) : null,
        h('div', {className: 'vkm-actions'},
          m.status === 'proposed' ? button('Accept', () => onAct({action: 'memory.accept', id: m.id, revision: m.revision}), {disabled: busy}) : button(m.stale ? 'Still true' : 'Reverify', () => onAct({action: 'memory.verify', id: m.id, revision: m.revision, ...(m.expiresAt && Date.parse(m.expiresAt) <= Date.now() ? {expiresAt: null} : {})}), {disabled: busy}),
          button(m.pinned ? 'Unpin' : 'Pin', () => onAct({action: 'memory.pin', id: m.id, revision: m.revision, pinned: !m.pinned}), {disabled: busy}),
          button(m.stale ? 'Edit' : 'Correct', () => onEdit(m), {disabled: busy}),
          button('Remove', () => {if (window.confirm('Remove this project memory?')) onAct({action: 'memory.remove', id: m.id, revision: m.revision});}, {disabled: busy, className: 'vkm-danger'})));
    }
    function ArtifactCard({artifact: a, projectId, onVersion, onAct, openSession, busy, found}) {
      return h('article', {className: 'vkm-card' + (found ? ' vkm-found' : ''), id: 'vkm-' + a.id}, h('span', {className: 'vkm-badge'}, a.kind),
        h('h3', null, a.title), h('p', null, a.description), h(Source, {source: a.source, openSession}),
        h('details', {open: a.versions.length === 1}, h('summary', null, a.versions.length + ' version' + (a.versions.length === 1 ? '' : 's')),
          [...a.versions].reverse().map((v) => h('div', {key: v.id, className: 'vkm-version'},
            h('div', null, h('div', null, 'v' + v.number + ' \u00b7 ' + v.filename), h('small', {className: 'vkm-meta'}, when(v.createdAt) + ' \u00b7 ' + Math.ceil(v.size / 1024) + ' KiB'), h('div', {className: 'vkm-meta', title: v.sha256}, 'SHA-256 ' + v.sha256.slice(0, 12))),
            v.available === false ? h('span', {className: 'vkm-meta'}, 'Metadata only') : h('a', {className: 'vkm-button', href: BASE + '/download?projectId=' + encodeURIComponent(projectId) + '&artifactId=' + encodeURIComponent(a.id) + '&versionId=' + encodeURIComponent(v.id)}, 'Download')))),
        h('div', {className: 'vkm-actions'}, button('New version', () => onVersion(a), {disabled: busy}), button('Remove', () => {if (window.confirm('Remove this artifact from the library?')) onAct({action: 'artifact.remove', id: a.id, revision: a.revision});}, {disabled: busy, className: 'vkm-danger'})));
    }
    function Transfer({data, onAct, onError, busy}) {
      const [memoryIds, setMemoryIds] = useState(data.memories.map((m) => m.id));
      const [artifactIds, setArtifactIds] = useState(data.artifacts.map((a) => a.id));
      const [includeData, setIncludeData] = useState(false);
      const [reviewed, setReviewed] = useState(false);
      const [pending, setPending] = useState(null);
      const [exporting, setExporting] = useState(false);
      const [task, setTask] = useState({title: '', instructions: '', environment: '', requirements: '', workflowId: '', workflowVersion: ''});
      const changeTask = (key, value) => setTask((current) => ({...current, [key]: value}));
      const toggle = (setter, id) => setter((list) => list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
      return h('div', {className: 'vkm-transfer'},
        h('section', {className: 'vkm-card'}, h('h2', null, 'Export a portable task package'),
          h('p', {className: 'vkm-sub'}, 'Packages contain selected project notes and evidence metadata. File data is optional. Project root paths and acceptance status are not transferred. Store credential references instead of values.'),
          h('div', {className: 'vkm-fields'},
            h('div', null, h('h3', null, 'Memories'), h('div', {className: 'vkm-checklist'}, data.memories.map((m) => h('label', {className: 'vkm-inline', key: m.id}, h('input', {type: 'checkbox', checked: memoryIds.includes(m.id), onChange: () => toggle(setMemoryIds, m.id)}), m.title)))),
            h('div', null, h('h3', null, 'Artifacts'), h('div', {className: 'vkm-checklist'}, data.artifacts.map((a) => h('label', {className: 'vkm-inline', key: a.id}, h('input', {type: 'checkbox', checked: artifactIds.includes(a.id), onChange: () => toggle(setArtifactIds, a.id)}), a.title))))),
          h('label', {className: 'vkm-inline'}, h('input', {type: 'checkbox', checked: includeData, onChange: (e) => setIncludeData(e.target.checked)}), 'Include artifact file data (maximum package 12 MiB)'),
          includeData ? h('label', {className: 'vkm-inline'}, h('input', {type: 'checkbox', checked: reviewed, onChange: (e) => setReviewed(e.target.checked)}), 'I reviewed these artifacts and removed sensitive content') : null,
          h('details', null, h('summary', null, 'Include task instructions and environment requirements'),
            h('div', {className: 'vkm-form'},
              field('Task title (optional)', {value: task.title, onChange: (e) => changeTask('title', e.target.value), maxLength: 160}),
              field('Task instructions', {value: task.instructions, onChange: (e) => changeTask('instructions', e.target.value), maxLength: 8000}, 'textarea'),
              h('div', {className: 'vkm-fields'}, field('Environment name', {value: task.environment, onChange: (e) => changeTask('environment', e.target.value), placeholder: 'Mac runner'}), field('Required tools (one per line)', {value: task.requirements, onChange: (e) => changeTask('requirements', e.target.value), placeholder: 'Swift 6\nXcode'}, 'textarea')),
              h('div', {className: 'vkm-fields'}, field('Workflow ID', {value: task.workflowId, onChange: (e) => changeTask('workflowId', e.target.value)}), field('Workflow version', {value: task.workflowVersion, onChange: (e) => changeTask('workflowVersion', e.target.value)})))),
          h('div', {className: 'vkm-actions'}, button(exporting ? 'Exporting\u2026' : 'Download package', async () => {
            setExporting(true);
            try {
              const manifest = task.title.trim() ? {title: task.title, instructions: task.instructions, ...(task.environment ? {environment: {name: task.environment, requirements: task.requirements.split('\n').map((r) => r.trim()).filter(Boolean)}} : {}), ...(task.workflowId ? {workflow: {id: task.workflowId, version: task.workflowVersion}} : {})} : null;
              const out = await request('/export', {projectId: data.project.id, memoryIds, artifactIds, includeData, confirmReviewed: reviewed, task: manifest});
              saveFile('vertex-task-package.json', out.package);
            }
            catch (error) {onError(error.message);} finally {setExporting(false);}
          }, {disabled: busy || exporting || (includeData && !reviewed), className: 'vkm-primary'}))),
        h('section', {className: 'vkm-card'}, h('h2', null, 'Everything as one Markdown file'),
          h('p', {className: 'vkm-sub'}, 'A file to read or keep: every memory by kind with its dates and source, the brief, and the list of artifacts (names and checksums, not the files). Text that looks like a credential is removed. It cannot be imported back: use a package for that.'),
          h('div', {className: 'vkm-actions'}, h('a', {className: 'vkm-button', href: BASE + '/markdown?projectId=' + encodeURIComponent(data.project.id)}, 'Download all knowledge (.md)'))),
        h('section', {className: 'vkm-card'}, h('h2', null, 'Import into this project'),
          h('p', {className: 'vkm-sub'}, 'Imported notes become proposals. Artifact checksums are verified before any data is saved. Packages do not execute setup scripts or restore credentials.'),
          field('Choose a Vertex JSON package', {type: 'file', accept: '.json,application/json', onChange: async (e) => {
            try {const file = e.target.files?.[0]; if (!file) return; if (file.size > 12 * 1024 * 1024) throw new Error('Package exceeds 12 MiB.'); const parsed = JSON.parse(await file.text()); if (parsed.format !== 'vertex-task-package' || parsed.version !== 1) throw new Error('Choose a Vertex task package version 1.'); setPending(parsed);}
            catch (error) {setPending(null); onError(error.message);}
          }}),
          pending ? h('div', {className: 'vkm-notice'}, h('p', null, 'From ' + (pending.project?.name || 'unknown project') + ': ' + (pending.memories?.length || 0) + ' memories and ' + (pending.artifacts?.length || 0) + ' artifacts.'),
            pending.task ? h('p', null, 'Task: ' + pending.task.title + '. Its instructions will be proposed for review.') : null,
            button('Import as proposals', async () => {const ok = await onAct({action: 'package.import', package: pending}); if (ok) setPending(null);}, {disabled: busy, className: 'vkm-primary'})) : null));
    }
    function Page({openSession, openPanel = () => {}, newChat = () => {}}) {
      const [data, setData] = useState(null);
      const [projectId, setProjectId] = useState('');
      const [tab, setTab] = useState('overview');
      const [query, setQuery] = useState('');
      const [filter, setFilter] = useState('all');
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [busy, setBusy] = useState(false);
      const [form, setForm] = useState(null);
      // An entry picked in the Cmd+K search: its project and tab open, and the
      // card is brought into view. The palette leaves the target on window
      // because this page may not be mounted yet when a row is picked.
      const [found, setFound] = useState(null);
      useEffect(() => {
        const take = () => {
          const target = window.__vxKnowledgeOpen;
          if (!target || typeof target.projectId !== 'string') return;
          window.__vxKnowledgeOpen = null;
          setProjectId(target.projectId); setTab(target.kind === 'artifact' ? 'artifacts' : 'memories'); setQuery(''); setFilter('all'); setForm(null); setFound(String(target.id || ''));
        };
        take(); window.addEventListener('vx-knowledge-open', take);
        return () => window.removeEventListener('vx-knowledge-open', take);
      }, []);
      useEffect(() => {
        const card = found ? document.getElementById('vkm-' + found) : null;
        if (!card) return undefined;
        card.scrollIntoView({block: 'center'});
        const timer = setTimeout(() => setFound(null), 4000);
        return () => clearTimeout(timer);
      }, [found, data, tab]);
      // Only the answer to the newest question is shown: an older one (the list
      // asked before a project was chosen) may come back last.
      const asked = React.useRef(0);
      const reload = useCallback(async () => {
        const mine = ++asked.current;
        try {const next = await request('/state' + (projectId ? '?projectId=' + encodeURIComponent(projectId) : '')); if (mine !== asked.current) return; setData(next); if (!projectId && next.projects.length) setProjectId((chosen) => chosen || next.projects[0].id);}
        catch (e) {setError(e.message);}
      }, [projectId]);
      useEffect(() => {void reload(); const timer = setInterval(() => {if (!document.hidden) void reload();}, 20000); return () => clearInterval(timer);}, [reload]);
      const act = async (input) => {
        setBusy(true); setError(''); setNotice('');
        try {
          const result = await request('/act', {projectId, ...input});
          if (input.action === 'project.create') setProjectId(result.project.id);
          setForm(null);
          if (result.imported) setNotice('Imported ' + result.imported.memories + ' memory proposals and ' + result.imported.artifacts + ' artifacts.');
          else if (result.sent) setNotice('Sent to the vault: ' + result.sent.path);
          else setNotice('Saved.');
          await reload();
          return true;
        } catch (e) {setError(e.message); return false;} finally {setBusy(false);}
      };
      const memories = (data?.memories ?? []).filter((m) => (!query || (m.title + ' ' + m.text).toLowerCase().includes(query.toLowerCase())) && (filter === 'all' || filter === 'review' && (m.status === 'proposed' || m.stale) || filter === 'pinned' && m.pinned)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
      const artifacts = (data?.artifacts ?? []).filter((a) => !query || (a.title + ' ' + a.description).toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return h('div', {className: 'vkm', 'data-testid': 'project-memory'}, h('style', null, CSS), h('div', {className: 'vkm-wrap'},
        h('div', {className: 'vkm-head'}, h('div', null, h('h1', null, 'Knowledge'), h('p', {className: 'vkm-sub'}, 'Decisions, evidence and lessons that carry into the next session.')),
          button('Add project', () => setForm({type: 'project'}), {disabled: busy})),
        error ? h('div', {className: 'vkm-notice error', role: 'alert'}, error) : null,
        notice ? h('div', {className: 'vkm-notice', role: 'status'}, notice) : null,
        form?.type === 'project' ? h(ProjectForm, {workspaces: data?.workspaces ?? [], onSave: act, onCancel: () => setForm(null), busy}) : null,
        !data ? h('div', {className: 'vkm-empty'}, error ? 'Project knowledge could not load.' : 'Loading\u2026') : null,
        data && !data.projects.length ? h('div', {className: 'vkm-empty'}, h('h2', null, 'Keep what you learn'), h('p', null, 'Add a repository or folder, then record its decisions and evidence. Accepted notes are retrieved when relevant to a new turn; pinned notes are always considered.')) : null,
        data?.projects.length ? h('div', null,
          h('div', {className: 'vkm-bar'}, h('select', {className: 'vkm-project', 'aria-label': 'Project', value: projectId, onChange: (e) => {setProjectId(e.target.value); setForm(null); setQuery(''); setError(''); setNotice('');}}, data.projects.map((p) => h('option', {key: p.id, value: p.id}, p.name))),
            h('span', {className: 'vkm-meta vkm-grow'}, data.project?.root),
            data.proposing ? h('label', {className: 'vkm-inline', title: 'A chat quiet for ' + data.proposing.idleMinutes + ' minutes is read once by the model, in the background. What was decided in it is proposed here and in the Inbox; nothing is accepted without you.'}, h('input', {type: 'checkbox', checked: data.proposing.enabled, disabled: busy, onChange: (e) => act({action: 'propose.set', enabled: e.target.checked})}), 'Propose memories from finished chats') : null),
          h('div', {className: 'vkm-bar', role: 'group', 'aria-label': 'Project knowledge views'}, [['overview', 'Overview'], ['memories', 'Memories'], ['artifacts', 'Artifacts'], ['brief', 'Project brief'], ['transfer', 'Import / export']].map(([id, title]) => button(title, () => {setTab(id); setForm(null);}, {key: id, 'aria-pressed': tab === id}))),
          data.vault ? h('div', {className: 'vkm-bar'},
            h('span', {className: 'vkm-meta vkm-grow'}, !data.vault.connected ? 'Obsidian vault: not connected. Install the Obsidian connector in Settings, Connectors, to send what you accept here to your vault.'
              : 'Obsidian vault "' + data.vault.vaultId + '" (connector ' + data.vault.connector + '): ' + (data.vault.waiting ? data.vault.waiting + (data.vault.waiting === 1 ? ' accepted memory' : ' accepted memories') + ' not sent yet.' : 'everything accepted was sent.') + (data.vault.last ? ' Last note: ' + data.vault.last.path + '.' : '')),
            data.vault.connected ? button('Vault id', () => {const next = window.prompt('Vault id', data.vault.vaultId); if (next) act({action: 'vault.set', vaultId: next});}, {disabled: busy}) : null,
            data.vault.connected ? button('Send to the vault', () => act({action: 'vault.send'}), {disabled: busy || !data.vault.waiting, title: 'Writes one new note in inbox/ with what was accepted since the last one and the project brief. No existing note is changed.'}) : null) : null,
          tab === 'memories' || tab === 'artifacts' ? h('div', {className: 'vkm-bar'},
            h('input', {className: 'vkm-search', type: 'search', placeholder: 'Search ' + tab, 'aria-label': 'Search ' + tab, value: query, onChange: (e) => setQuery(e.target.value)}),
            tab === 'memories' ? h('select', {style: {width: 'auto'}, 'aria-label': 'Memory filter', value: filter, onChange: (e) => setFilter(e.target.value)}, h('option', {value: 'all'}, 'All memories'), h('option', {value: 'review'}, 'Needs review'), h('option', {value: 'pinned'}, 'Pinned')) : null,
            button(tab === 'memories' ? 'Add memory' : 'Capture artifact', () => setForm({type: tab === 'memories' ? 'memory' : 'artifact'}), {className: 'vkm-primary', disabled: !data.project || busy})) : null,
          tab === 'overview' && data.project ? h(Overview, {key: data.project.id, project: data.project, onAct: act, openSession, openPanel, newChat, busy}) : null,
          form?.type === 'memory' ? h(MemoryForm, {key: form.initial?.id || 'new-memory', initial: form.initial, onSave: act, onCancel: () => setForm(null), busy}) : null,
          form?.type === 'artifact' ? h(ArtifactForm, {key: form.initial?.id || 'new-artifact', initial: form.initial, onSave: act, onCancel: () => setForm(null), busy}) : null,
          tab === 'memories' ? memories.length ? h('div', {className: 'vkm-grid'}, memories.map((m) => h(MemoryCard, {key: m.id, memory: m, found: found === m.id, onAct: act, onEdit: (initial) => setForm({type: 'memory', initial}), openSession, busy}))) : h('div', {className: 'vkm-empty'}, query || filter !== 'all' ? 'No memories match this filter.' : 'Record a decision, constraint, procedure, question or lesson, with its source.') : null,
          tab === 'artifacts' ? artifacts.length ? h('div', {className: 'vkm-grid'}, artifacts.map((a) => h(ArtifactCard, {key: a.id, artifact: a, projectId, found: found === a.id, onVersion: (initial) => setForm({type: 'artifact', initial}), onAct: act, openSession, busy}))) : h('div', {className: 'vkm-empty'}, query ? 'No artifacts match this search.' : 'Capture reports, screenshots, patches and other evidence from this project.') : null,
          tab === 'brief' && data.brief ? h('div', null,
            h('div', {className: 'vkm-bar'}, h('p', {className: 'vkm-sub vkm-grow'}, 'A current view assembled from recorded evidence. Unverified and stale claims stay in Needs review.'), button('Download brief', () => saveFile('project-brief.md', data.brief.markdown, 'text/markdown')), h('a', {className: 'vkm-button', href: BASE + '/markdown?projectId=' + encodeURIComponent(projectId), title: 'Every memory by kind with its dates and source, this brief, and the list of artifacts. Text that looks like a credential is removed.'}, 'Download all knowledge (.md)')),
            data.brief.sections.map((section) => h('section', {className: 'vkm-card', key: section.id, style: {marginBottom: 14}}, h('h2', null, section.title),
              section.items.length ? section.items.map((item) => h('div', {className: 'vkm-listitem', key: item.id}, h('h3', null, item.title), h('p', null, item.text), h(Source, {source: item.source, openSession}))) : h('p', {className: 'vkm-sub'}, 'No recorded items.')))) : null,
          tab === 'transfer' && data.project ? h(Transfer, {key: projectId + ':' + data.memories.length + ':' + data.artifacts.length, data, onAct: act, onError: setError, busy}) : null) : null));
    }
    const outside = async (path, input) => {
      const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store', ...(input ? {method: 'POST', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(input)} : {})});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Request failed.');
      return data;
    };
    // A project as one object: its folders, what a new chat of it starts with,
    // its chats and its missions, next to the knowledge the other tabs hold.
    function Overview({project, onAct, openSession, openPanel, newChat, busy}) {
      const [view, setView] = useState(null), [environments, setEnvironments] = useState([]), [profiles, setProfiles] = useState([]), [missions, setMissions] = useState(null), [error, setError] = useState('');
      useEffect(() => {
        let active = true;
        const load = () => request('/overview?projectId=' + encodeURIComponent(project.id)).then((next) => {
          if (!active) return; setView(next); setError('');
          outside('/api/missions/state').then((state) => { if (active) setMissions((state.missions || []).filter((m) => next.roots.includes(m.cwd) || next.workspaceIds.includes(m.workspaceId))); }).catch(() => {});
        }).catch((e) => { if (active) setError(e.message); });
        load(); const timer = setInterval(() => { if (!document.hidden) load(); }, 20000);
        outside('/api/environments/state').then((state) => { if (active) setEnvironments(state.environments || []); }).catch(() => {});
        outside('/api/capability-profiles/state').then((state) => { if (active) setProfiles(state.profiles || []); }).catch(() => {});
        return () => { active = false; clearInterval(timer); };
      }, [project.id]);
      const pick = (label, key, options) => h('label', null, label, h('select', {'aria-label': label, value: project[key] || '', disabled: busy, onChange: (e) => onAct({action: 'project.update', revision: project.revision, [key]: e.target.value})},
        h('option', {value: ''}, 'None'), options.map((o) => h('option', {key: o.id, value: o.id}, o.name || o.title || o.id)), project[key] && !options.some((o) => o.id === project[key]) ? h('option', {value: project[key]}, project[key] + ' (missing)') : null));
      if (error) return h('div', {className: 'vkm-notice error', role: 'alert'}, error);
      if (!view) return h('div', {className: 'vkm-empty'}, 'Loading\u2026');
      const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
      return h('div', {className: 'vkm-grid'},
        h('section', {className: 'vkm-card'}, h('h2', null, 'Folders'), view.roots.map((root) => h('p', {key: root, className: 'vkm-source'}, root)),
          h('p', {className: 'vkm-sub'}, project.git ? 'One repository: its worktrees and clones belong to the project.' : 'A folder that is not a git repository.'),
          h('div', {className: 'vkm-actions'}, button('New chat in this project', () => newChat(view.workspaceIds[0]), {className: 'vkm-primary', disabled: !view.workspaceIds.length, title: view.workspaceIds.length ? '' : 'Add the folder as a workspace first.'}))),
        h('section', {className: 'vkm-card'}, h('h2', null, 'A new chat starts with'), h('div', {className: 'vkm-form', style: {margin: 0, border: 0, padding: 0}}, pick('Environment', 'environmentId', environments), pick('Capability profile', 'capabilityProfileId', profiles)),
          h('p', {className: 'vkm-sub'}, 'Set on every new chat opened in a folder of this project. A chat can still change them.')),
        h('section', {className: 'vkm-card'}, h('h2', null, 'Chats'), h('p', {className: 'vkm-sub'}, count(view.counts.chats, 'chat', 'chats') + (view.chats.some((c) => c.running) ? ', ' + view.chats.filter((c) => c.running).length + ' running' : '')),
          view.chats.slice(0, 8).map((chat) => h('div', {className: 'vkm-version', key: chat.id}, h('span', {className: 'vkm-grow'}, chat.title, chat.running ? h('span', {className: 'vkm-badge', style: {marginLeft: 8}}, 'running') : null), button('Open', () => openSession(chat.id))))),
        h('section', {className: 'vkm-card'}, h('h2', null, 'Missions'), !missions ? h('p', {className: 'vkm-sub'}, 'Loading\u2026') : !missions.length ? h('p', {className: 'vkm-sub'}, 'No mission in this project yet.') : missions.slice(0, 8).map((m) => h('div', {className: 'vkm-version', key: m.id}, h('span', {className: 'vkm-grow'}, m.title), h('span', {className: 'vkm-badge'}, String(m.status || '').replaceAll('_', ' ')))),
          h('div', {className: 'vkm-actions'}, button('Open Missions', () => openPanel('missions')))),
        h('section', {className: 'vkm-card'}, h('h2', null, 'Knowledge'), h('p', null, count(view.counts.memories, 'accepted memory', 'accepted memories') + ', ' + view.counts.review + ' to review, ' + count(view.counts.artifacts, 'artifact', 'artifacts') + '.'),
          h('p', {className: 'vkm-sub'}, 'Accepted memories are given to the chats of this project when they are relevant.'),
          h('label', null, 'Ask if a memory is still true after', h('select', {'aria-label': 'Ask if a memory is still true after', value: String(project.staleAfterDays ?? 60), disabled: busy, onChange: (e) => onAct({action: 'project.update', revision: project.revision, staleAfterDays: Number(e.target.value)})},
            [...new Set([30, 60, 90, 180, 365, project.staleAfterDays ?? 60])].filter((n) => n > 0).sort((a, b) => a - b).map((n) => h('option', {key: n, value: String(n)}, n + ' days')), h('option', {value: '0'}, 'Never'))),
          h('p', {className: 'vkm-sub'}, 'Counted from the day a memory was last accepted or confirmed. Until you answer, chats get it marked as possibly out of date.')));
    }
    // The project's defaults reach a new chat once, while it is still blank.
    // Kept outside the component: the dock is mounted again while the chat opens.
    const settled = new Set(), notes = new Map();
    function createProjectDefaults(ctx) {
      return function ProjectDefaults({sessionId, useSessions}) {
        const blank = useSessions((state) => state.byId[sessionId]?.blank !== false);
        const [, redraw] = useState(0);
        useEffect(() => {
          if (!blank || !sessionId || settled.has(sessionId)) return undefined;
          let active = true;
          (async () => {
            const context = await request('/context?sessionId=' + encodeURIComponent(sessionId));
            if (!active || !context.projectId || settled.has(sessionId)) return;
            const project = (await request('/state')).projects.find((p) => p.id === context.projectId);
            if (!active || !project || (!project.environmentId && !project.capabilityProfileId)) return;
            settled.add(sessionId);
            const done = [], failed = [];
            if (project.environmentId) await outside('/api/environments/bind', {sessionId, id: project.environmentId}).then(() => done.push('its environment'), () => failed.push('the environment'));
            if (project.capabilityProfileId) await outside('/api/capability-profiles/act', {action: 'session.bind', sessionId, profileId: project.capabilityProfileId}).then(() => done.push('its capability profile'), () => failed.push('the capability profile'));
            notes.set(sessionId, 'Project ' + project.name + ': ' + (done.length ? 'this chat starts with ' + done.join(' and ') + '.' : '') + (failed.length ? ' Could not set ' + failed.join(' and ') + '.' : ''));
            if (notes.size > 200) notes.delete(notes.keys().next().value);
            if (active) redraw((n) => n + 1);
          })().catch(() => {});
          return () => { active = false; };
        }, [sessionId, blank]);
        const note = blank ? notes.get(sessionId) : null;
        return note ? h('div', {style: {fontSize: 12, opacity: .75, padding: '2px 4px'}, role: 'status'}, note) : null;
      };
    }
    // Projects, like the Claude apps: a list of projects, and a project page
    // with a composer and its chats, its instructions, its files and memories.
    const PCSS = '.vpj{height:100%;overflow:auto;color:var(--dsw-alias-text-primary,#202124);background:var(--dsw-alias-background-primary,#fff)}.vpj *{box-sizing:border-box}.vpj-wrap{max-width:1080px;margin:auto;padding:36px 32px 60px}.vpj h1{font-size:28px;margin:0}.vpj h2{font-size:15px;margin:0;font-weight:600}.vpj-sub,.vpj-meta{color:var(--dsw-alias-text-secondary,#6b7280)}.vpj-sub{margin:6px 0 0}.vpj-meta{font-size:13px}.vpj-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}.vpj button,.vpj label.vpj-btn{font:inherit;font-size:14px;color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:10px;padding:8px 14px;cursor:pointer}.vpj button:disabled{opacity:.5;cursor:default}.vpj .vpj-primary{background:#4d6bfe;border-color:#4d6bfe;color:#fff;font-weight:500}.vpj .vpj-link{border:0;padding:4px 6px;color:var(--dsw-alias-text-secondary,#6b7280)}.vpj .vpj-danger{color:#d4483b}.vpj input,.vpj textarea{font:inherit;color:inherit;background:var(--dsw-alias-background-primary,#fff);border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:10px;padding:10px 12px;width:100%}.vpj textarea{resize:vertical;min-height:120px}.vpj-search{margin:22px 0 16px}.vpj-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}.vpj .vpj-card{width:100%;border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:14px;padding:18px;display:flex;flex-direction:column;gap:8px;min-height:150px;text-align:left;cursor:pointer;background:transparent;font:inherit;color:inherit}.vpj .vpj-card:hover{border-color:#b9c3f9}.vpj-card .vpj-name{font-weight:600;font-size:16px}.vpj-card .vpj-desc{color:var(--dsw-alias-text-secondary,#6b7280);font-size:14px;flex:1}.vpj-tile{width:40px;height:40px;border-radius:11px;display:grid;place-items:center;font-size:20px;flex:none;color:#3c4043;font-weight:600}.vpj-two{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:28px;margin-top:22px}.vpj-comp{border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:16px;padding:12px 14px;box-shadow:0 2px 10px rgba(0,0,0,.05)}.vpj-comp textarea{border:0;padding:4px 2px;min-height:56px;outline:none;background:transparent}.vpj-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.vpj-chip{border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:999px;padding:2px 10px;font-size:12px;color:var(--dsw-alias-text-secondary,#6b7280)}.vpj-grow{flex:1}.vpj-chats{margin-top:16px}.vpj-chat{display:block;width:100%;text-align:left;border:0!important;border-bottom:1px solid var(--dsw-alias-border-primary,#eef0f3)!important;border-radius:0!important;padding:12px 4px!important}.vpj-chat b{font-weight:500;display:block}.vpj-pane{border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:14px;padding:16px;margin-bottom:14px}.vpj-pane-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}.vpj-pane p{margin:0;font-size:13.5px;color:var(--dsw-alias-text-secondary,#6b7280);white-space:pre-wrap;overflow-wrap:anywhere}.vpj-cap{height:6px;background:var(--dsw-alias-background-tertiary,#eef0f3);border-radius:4px;margin:6px 0 4px;overflow:hidden}.vpj-cap i{display:block;height:100%;background:#4d6bfe}.vpj-file{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-primary,#f0f1f3);font-size:13.5px}.vpj-file .vpj-ext{width:32px;height:36px;border-radius:6px;border:1px solid var(--dsw-alias-border-primary,#e5e7eb);font-size:9px;display:grid;place-items:center;font-weight:600;flex:none;color:var(--dsw-alias-text-secondary,#6b7280)}.vpj-file .vpj-fname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vpj-file input{width:auto}.vpj-file button{padding:2px 8px}.vpj-notice{border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:10px;padding:10px 12px;margin:12px 0;font-size:14px}.vpj-notice.error{border-color:#e7a29b;color:#b3261e}.vpj-empty{padding:50px 10px;text-align:center;color:var(--dsw-alias-text-secondary,#6b7280)}.vpj-dim{position:fixed;inset:0;background:rgba(0,0,0,.3);z-index:50;display:grid;place-items:center;padding:16px}.vpj-dialog{background:var(--dsw-alias-background-primary,#fff);border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.25);width:min(560px,100%);max-height:calc(100vh - 32px);overflow:auto;padding:22px 24px;display:grid;gap:14px}.vpj-dialog label{display:grid;gap:6px;font-size:13px;font-weight:500}.vpj-icons{display:flex;flex-wrap:wrap;gap:6px}.vpj-icons button{width:38px;height:38px;padding:0;font-size:18px;border-radius:10px}.vpj-icons button[aria-pressed=true]{outline:2px solid #4d6bfe;outline-offset:1px}.vpj-menu{position:relative}.vpj-menu-list{position:absolute;right:0;top:44px;z-index:5;background:var(--dsw-alias-background-primary,#fff);border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.14);padding:6px;display:grid;min-width:220px}.vpj-menu-list button{border:0;text-align:left;border-radius:8px}.vpj-menu-list button:hover{background:var(--dsw-alias-background-secondary,#f3f4f6)}.vpj input:focus-visible,.vpj textarea:focus-visible,.vpj button:focus-visible,.vpj-card:focus-visible{outline:2px solid #4d6bfe;outline-offset:2px}.vpj-cardbox{position:relative}.vpj .vpj-pin{position:absolute;top:12px;right:12px;width:34px;height:34px;padding:0;border:0;border-radius:9px;display:grid;place-items:center;color:var(--dsw-alias-text-secondary,#6b7280);opacity:0}.vpj-cardbox:hover .vpj-pin,.vpj .vpj-pin:focus-visible,.vpj .vpj-pin[aria-pressed=true]{opacity:1}.vpj .vpj-pin[aria-pressed=true]{color:#4d6bfe}.vpj .vpj-pin:hover{background:var(--dsw-alias-background-secondary,#f3f4f6)}.vpj-group{margin-bottom:10px}.vpj .vpj-group-head{display:flex;align-items:center;gap:8px;width:100%;border:0;padding:10px 4px;color:var(--dsw-alias-text-secondary,#6b7280);font-weight:500}.vpj-tree{margin-left:14px;border-left:1.5px solid var(--dsw-alias-border-primary,#e5e7eb);padding-left:10px}.vpj-work{color:#4d6bfe;border-color:#c9d3ff}.vpj-wait{color:#b26a00;border-color:#f0c98a}.vpj-state{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;border:1.5px solid #9aa0a6;vertical-align:0}.vpj-state-working{border-color:#4d6bfe;border-right-color:transparent}.vpj-state-blocked{background:#e0912a;border-color:#e0912a}.vpj-state-failed{background:#d4483b;border-color:#d4483b}.vpj-state-done{background:#2e9d5b;border-color:#2e9d5b}.vpj-state-idle{border-style:dashed}.vpj-mine{margin:14px 4px 4px;font-size:13px!important;color:var(--dsw-alias-text-secondary,#6b7280)}@media(hover:none){.vpj .vpj-pin{opacity:1}}@media(max-width:860px){.vpj-two{grid-template-columns:1fr}}@media(max-width:600px){.vpj-wrap{padding:18px 16px 90px}.vpj-grid{display:block}.vpj .vpj-card>.vpj-meta{display:none}.vpj .vpj-pin{top:50%;transform:translateY(-50%);right:0}.vpj .vpj-card{padding-right:44px!important;flex-direction:row;align-items:center;min-height:0;border:0;border-bottom:1px solid var(--dsw-alias-border-primary,#f0f1f3);border-radius:0;padding:14px 2px;gap:14px}.vpj-card .vpj-desc{display:none}.vpj-card-text{display:grid;gap:2px}.vpj-head .vpj-new{position:fixed;right:18px;bottom:24px;z-index:6;border-radius:999px;padding:12px 18px;box-shadow:0 6px 16px rgba(77,107,254,.35)}.vpj button{min-height:40px}}.vpj .vpj-more{position:absolute;top:12px;right:12px;width:34px;height:34px;padding:0;border:0;border-radius:9px;display:grid;place-items:center;color:var(--dsw-alias-text-secondary,#6b7280);background:transparent;cursor:pointer;opacity:0}.vpj-cardbox:hover .vpj-more,.vpj .vpj-more:focus-visible,.vpj .vpj-more[aria-expanded=true]{opacity:1}.vpj .vpj-more:hover,.vpj .vpj-more[aria-expanded=true]{background:var(--dsw-alias-background-secondary,#f3f4f6)}.vpj .vpj-cardbox .vpj-pin{right:50px}.vpj .vpj-cardmenu{top:50px;right:12px;min-width:200px}.vpj .vpj-cardmenu button{padding:8px 10px;background:transparent;color:inherit;font:inherit;cursor:pointer}.vpj .vpj-cardmenu button.vpj-danger{color:#d4483b}.vpj-menu-sep{height:1px;margin:4px 2px;background:var(--dsw-alias-border-primary,#e5e7eb)}@media(hover:none){.vpj .vpj-more{opacity:1}}@media(max-width:600px){.vpj .vpj-more{top:50%;transform:translateY(-50%);right:0;opacity:1}.vpj .vpj-cardbox .vpj-pin{right:38px}.vpj .vpj-cardbox .vpj-card{padding-right:84px!important}.vpj .vpj-cardmenu{top:calc(50% + 22px);right:0}}';
    const ICONS = ['', '\ud83d\udcc1', '\ud83d\udee0\ufe0f', '\ud83e\udded', '\ud83d\udcda', '\ud83e\uddea', '\ud83d\udca1', '\u2708\ufe0f', '\ud83c\udf77', '\ud83c\udfe0', '\ud83d\udcbc', '\ud83c\udfa8', '\ud83d\udcc8', '\ud83e\ude7a', '\ud83c\udf93', '\ud83d\udc0b'];
    const COLORS = ['#e8edff', '#fff1e0', '#fde8ef', '#e3f6ee', '#f1e8ff', '#e6f4fb', '#fdf6d8', '#eceef1'];
    const ago = (value) => {
      const t = typeof value === 'number' ? value : Date.parse(value); if (!Number.isFinite(t)) return '';
      const s = Math.max(0, (Date.now() - t) / 1000);
      if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago';
      if (s < 172800) return 'yesterday'; if (s < 30 * 86400) return Math.floor(s / 86400) + ' days ago';
      return new Date(t).toLocaleDateString();
    };
    const size = (n) => n < 1024 ? n + ' B' : n < 1024 * 1024 ? Math.round(n / 1024) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB';
    function Tile({project, big}) {
      const px = big ? 48 : 40;
      return h('div', {className: 'vpj-tile', 'aria-hidden': true, style: {background: project.color || '#eceef1', width: px, height: px, fontSize: big ? 24 : 20}}, project.icon || (project.name || '?').slice(0, 1).toUpperCase());
    }
    function ProjectDialog({initial, onSave, onClose, busy}) {
      const [v, setV] = useState({name: initial?.name || '', description: initial?.description || '', icon: initial?.icon || '', color: initial?.color || '', instructions: initial?.instructions || '', repo: initial?.repo || ''});
      const set = (key) => (e) => setV((x) => ({...x, [key]: e.target.value}));
      return h('div', {className: 'vpj-dim', onClick: (e) => { if (e.target === e.currentTarget) onClose(); }},
        h('form', {className: 'vpj-dialog', role: 'dialog', 'aria-label': initial ? 'Edit project' : 'New project', onSubmit: (e) => { e.preventDefault(); onSave(v); }},
          h('h1', {style: {fontSize: 20}}, initial ? 'Edit project' : 'New project'),
          !initial ? h('p', {className: 'vpj-meta', style: {margin: 0}}, 'A project groups chats with their own instructions and files. It gets a folder of its own; to make a project of a repository, add it from Knowledge.') : null,
          h('label', null, 'Name', h('input', {value: v.name, onChange: set('name'), maxLength: 120, required: true, autoFocus: true, placeholder: 'Trip to Kerala'})),
          h('label', null, 'What it is about (optional)', h('input', {value: v.description, onChange: set('description'), maxLength: 300, placeholder: 'Itinerary, bookings and packing list'})),
          h('div', null, h('div', {style: {fontSize: 13, fontWeight: 500, marginBottom: 6}}, 'Icon and colour'),
            h('div', {className: 'vpj-icons', role: 'group', 'aria-label': 'Icon'}, ICONS.map((icon) => h('button', {key: icon || 'letter', type: 'button', 'aria-pressed': v.icon === icon, 'aria-label': icon || 'First letter', onClick: () => setV((x) => ({...x, icon}))}, icon || (v.name || 'A').slice(0, 1).toUpperCase()))),
            h('div', {className: 'vpj-icons', role: 'group', 'aria-label': 'Colour', style: {marginTop: 8}}, COLORS.map((color) => h('button', {key: color, type: 'button', 'aria-pressed': v.color === color, 'aria-label': 'Colour ' + color, style: {background: color}, onClick: () => setV((x) => ({...x, color}))})))),
          !initial?.git ? h('label', null, 'GitHub repository (optional)', h('input', {value: v.repo, onChange: set('repo'), maxLength: 200, placeholder: 'owner/name, like acme/infra', 'aria-describedby': 'vpj-repo-note'}), h('span', {id: 'vpj-repo-note', className: 'vpj-meta'}, 'Code sessions and the Coder workspace of the project start from it.')) : null,
          h('label', null, 'Instructions (optional)', h('textarea', {value: v.instructions, onChange: set('instructions'), maxLength: 16000, placeholder: 'How should the model work in this project? Tone, language, what to always check\u2026'})),
          h('div', {className: 'vpj-bar'}, h('span', {className: 'vpj-grow'}), h('button', {type: 'button', onClick: onClose}, 'Cancel'), h('button', {type: 'submit', className: 'vpj-primary', disabled: busy || !v.name.trim()}, initial ? 'Save' : 'Create project'))));
    }
    const readBase64 = (file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
      reader.onerror = () => reject(new Error('Could not read ' + file.name + '.'));
      reader.readAsDataURL(file);
    });
    // Panes plugins add to a project's page, above Instructions (the Coder workspace card of
    // vertex-plugins coder): window.__vxProjectPanes, a Map of id -> {order, Component}, and the
    // event vx-project-panes when it changes. Component gets {project}; a pane that throws is hidden.
    const paneList = () => { try { return [...(window.__vxProjectPanes?.entries?.() ?? [])].filter(([, p]) => typeof p?.Component === 'function').map(([id, p]) => ({id, order: Number(p.order) || 0, Component: p.Component})).sort((a, b) => a.order - b.order); } catch { return []; } };
    function useProjectPanes() {
      const [list, setList] = useState(paneList);
      useEffect(() => { const on = () => setList(paneList()); window.addEventListener('vx-project-panes', on); on(); return () => window.removeEventListener('vx-project-panes', on); }, []);
      return list;
    }
    class PaneBoundary extends React.Component {
      constructor(props) { super(props); this.state = {failed: false}; }
      static getDerivedStateFromError() { return {failed: true}; }
      componentDidCatch(error) { console.error('[projects] a project pane failed', this.props.id, error?.message ?? String(error)); }
      render() { return this.state.failed ? null : this.props.children; }
    }
    // The Code tab grouping of the apps (ProjectCodeGroups): the project chat and the threads it
    // started under it, then the person's own sessions.
    function codeGroups(chats, page) {
      const newest = (a, b) => (Date.parse(b.updatedAt) || b.updatedAt || 0) - (Date.parse(a.updatedAt) || a.updatedAt || 0);
      if (!page) return {hasGroup: false, threads: [], earlierChats: [], projectChat: null, mine: [...chats].sort(newest), working: 0, blocked: 0};
      const threads = (page.threads || []).filter((t) => t.startedBy === 'coordinator' || t.scheduledTask).sort(newest);
      const ids = new Set(threads.map((t) => t.id));
      const isChat = (c) => c.id === page.coordinatorId || c.preset === 'coordinator';
      const chatsOf = chats.filter(isChat).sort(newest);
      const projectChat = chatsOf.find((c) => c.id === page.coordinatorId) || (page.coordinatorId ? {id: page.coordinatorId, title: (page.project?.name || 'Project') + ': project chat'} : null);
      return {projectChat, threads, earlierChats: chatsOf.filter((c) => c.id !== projectChat?.id), mine: chats.filter((c) => !isChat(c) && !ids.has(c.id)).sort(newest),
        hasGroup: Boolean(projectChat || threads.length), working: threads.filter((t) => t.state === 'working').length, blocked: threads.filter((t) => t.state === 'blocked').length};
    }
    function ProjectView({project, budget, onBack, onAct, busy, openSession, newChat, openKnowledge, onEdit, reloadList, chatsOnly}) {
      const [view, setView] = useState(null), [threadsPage, setThreadsPage] = useState(null), [groupOpen, setGroupOpen] = useState(true), [files, setFiles] = useState(null), [prompt, setPrompt] = useState(''), [editing, setEditing] = useState(null), [menu, setMenu] = useState(false), [error, setError] = useState(''), [uploading, setUploading] = useState('');
      const load = useCallback(() => Promise.all([
        request('/overview?projectId=' + encodeURIComponent(project.id)).then(setView),
        request('/files?projectId=' + encodeURIComponent(project.id)).then((d) => setFiles(d.files)),
        // The project chat and its threads, when project threads are on this harness (grouped below).
        fetch('/api/project-threads/project?projectId=' + encodeURIComponent(project.id), {credentials: 'same-origin', cache: 'no-store'})
          .then((r) => r.ok ? r.json() : null, () => null).then(setThreadsPage),
      ]).catch((e) => setError(e.message)), [project.id]);
      useEffect(() => { void load(); const timer = setInterval(() => { if (!document.hidden) void load(); }, 20000); return () => clearInterval(timer); }, [load]);
      const workspaceId = project.workspaceId || view?.workspaceIds?.[0] || null;
      const shown = (files || []).filter((f) => f.kind === 'knowledge' || f.inContext);
      const inContext = shown.filter((f) => f.inContext);
      const used = inContext.reduce((n, f) => n + (f.characters || 0), 0);
      const share = budget > 0 ? Math.min(100, Math.round(used / budget * 100)) : 0;
      const act = async (input) => { const ok = await onAct({projectId: project.id, ...input}); if (ok) await load(); return ok; };
      const add = async (list) => {
        setError('');
        for (const file of [...list]) {
          if (file.size > 8 * 1024 * 1024) { setError(file.name + ' is over 8 MB.'); continue; }
          setUploading(file.name);
          try { await request('/act', {action: 'knowledge.upload', projectId: project.id, file: {name: file.name, mime: file.type || '', data: await readBase64(file)}}); }
          catch (e) { setError(file.name + ': ' + e.message); }
        }
        setUploading(''); await load(); reloadList();
      };
      const start = () => { if (!workspaceId) return; newChat(workspaceId, prompt.trim()); setPrompt(''); };
      const panes = useProjectPanes();
      return h('div', null,
        h('button', {className: 'vpj-link', onClick: onBack}, '\u2190 All projects'),
        h('div', {className: 'vpj-head', style: {marginTop: 12}},
          h('div', {style: {display: 'flex', gap: 14, alignItems: 'center', minWidth: 0}}, h(Tile, {project, big: true}), h('div', {style: {minWidth: 0}}, h('h1', null, project.name), project.description ? h('p', {className: 'vpj-sub'}, project.description) : null)),
          h('div', {className: 'vpj-menu'}, h('button', {'aria-label': 'Project actions', 'aria-expanded': menu, onClick: () => setMenu(!menu)}, '\u22ef'),
            menu ? h('div', {className: 'vpj-menu-list', role: 'menu'},
              h('button', {role: 'menuitem', onClick: () => { setMenu(false); onEdit(); }}, 'Edit name, icon and instructions'),
              h('button', {role: 'menuitem', onClick: () => { setMenu(false); void onAct({action: 'project.pin', projectId: project.id, pinned: !project.pinnedAt}).then(() => window.dispatchEvent(new Event('vx-projects-changed'))); }}, project.pinnedAt ? 'Unpin from the sidebar' : 'Pin to the sidebar'),
              h('button', {role: 'menuitem', onClick: () => { setMenu(false); openKnowledge(project.id); }}, 'Memories and evidence in Knowledge'),
              h('button', {role: 'menuitem', className: 'vpj-danger', onClick: () => { setMenu(false); openDeleteProject(project.id, {onDone: () => { reloadList(); onBack(); }}); }}, 'Delete project')) : null)),
        error ? h('div', {className: 'vpj-notice error', role: 'alert'}, error) : null,
        h('div', {className: 'vpj-two'},
          h('div', null,
            h('div', {className: 'vpj-comp'},
              h('textarea', {'aria-label': 'First message', placeholder: 'Start a chat in ' + project.name + '\u2026', value: prompt, onChange: (e) => setPrompt(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); start(); } }}),
              h('div', {className: 'vpj-bar'},
                project.instructions ? h('span', {className: 'vpj-chip'}, 'Instructions on') : null,
                inContext.length ? h('span', {className: 'vpj-chip'}, inContext.length + (inContext.length === 1 ? ' file' : ' files') + ' in context') : null,
                h('span', {className: 'vpj-grow'}),
                typeof window.__vxProjectChat === 'function' ? h('button', {onClick: () => projectChat(project.id), title: 'The project chat: its coordinator starts and follows threads for you.'}, 'Project chat') : null,
                h('button', {className: 'vpj-primary', onClick: start, disabled: !workspaceId, title: workspaceId ? 'Opens a new chat in this project with your message ready to send.' : 'Add the project folder as a workspace first.'}, 'New chat'))),
            !workspaceId && view ? h('p', {className: 'vpj-meta'}, 'This project\'s folder is not a workspace yet: add ' + project.root + ' as a workspace in the sidebar to start chats here.') : null,
            h('div', {className: 'vpj-chats'}, (() => {
              if (!view) return h('p', {className: 'vpj-meta'}, 'Loading\u2026');
              const groups = codeGroups(view.chats.filter((c) => !chatsOnly || c.chat || c.linked || c.preset === 'coordinator'), threadsPage);
              const row = (chat) => h('button', {key: chat.id, className: 'vpj-chat', onClick: () => openSession(chat.id)}, h('b', null, chat.title, chat.code ? h('span', {className: 'vpj-chip', style: {marginLeft: 8}, title: chat.linked ? 'A code session started from this project, in a sandbox of its own' : 'A code session in this project\'s folder'}, 'code') : null, chat.running ? h('span', {className: 'vpj-chip', style: {marginLeft: 8}}, 'running') : null), h('span', {className: 'vpj-meta'}, ago(chat.updatedAt)));
              const group = groups.hasGroup ? h('div', {className: 'vpj-group'},
                h('button', {type: 'button', className: 'vpj-group-head', 'aria-expanded': groupOpen, onClick: () => setGroupOpen(!groupOpen)},
                  h('span', null, 'Project chat and threads'),
                  groups.blocked ? h('span', {className: 'vpj-chip vpj-wait'}, groups.blocked + ' waiting') : null,
                  groups.working ? h('span', {className: 'vpj-chip vpj-work'}, groups.working + ' working') : null,
                  h('span', {className: 'vpj-grow'}), h('span', {'aria-hidden': true, className: 'vpj-chev'}, groupOpen ? '\u25be' : '\u25b8')),
                groupOpen ? [
                  groups.projectChat ? h('button', {key: 'pc', className: 'vpj-chat', onClick: () => openSession(groups.projectChat.id)}, h('b', null, groups.projectChat.title || 'Project chat'), h('span', {className: 'vpj-meta'}, groups.projectChat.updatedAt ? ago(groups.projectChat.updatedAt) : '')) : null,
                  h('div', {key: 'tree', className: 'vpj-tree'}, [...groups.threads.map((t) => h('button', {key: t.id, className: 'vpj-chat', onClick: () => openSession(t.id)},
                    h('b', null, h('span', {className: 'vpj-state vpj-state-' + t.state, title: t.state}), t.title),
                    h('span', {className: 'vpj-meta'}, [t.progress?.steps?.length ? t.progress.steps.filter((x) => x.state === 'done').length + '/' + t.progress.steps.length : '', t.updatedAt ? ago(t.updatedAt) : ''].filter(Boolean).join(' \u00b7 ')))),
                    ...groups.earlierChats.map((c) => h('button', {key: c.id, className: 'vpj-chat', onClick: () => openSession(c.id)}, h('b', null, c.title, h('span', {className: 'vpj-chip', style: {marginLeft: 8}}, 'earlier project chat')), h('span', {className: 'vpj-meta'}, ago(c.updatedAt))))]),
                ] : null) : null;
              const mine = groups.mine.length ? [groups.hasGroup ? h('h2', {key: 'mh', className: 'vpj-mine'}, 'Your chats and code sessions') : null, ...groups.mine.map(row)] : [];
              return !group && !mine.length ? h('p', {className: 'vpj-meta'}, 'No chat in this project yet.') : [group, ...mine];
            })())),
          h('div', null,
            panes.map((p) => h(PaneBoundary, {key: p.id, id: p.id}, h(p.Component, {project}))),
            h('section', {className: 'vpj-pane', 'aria-label': 'Instructions'},
              h('div', {className: 'vpj-pane-head'}, h('h2', {className: 'vpj-grow'}, 'Instructions'), editing === null ? h('button', {className: 'vpj-link', onClick: () => setEditing(project.instructions || '')}, project.instructions ? 'Edit' : 'Add') : null),
              editing === null ? h('p', null, project.instructions || 'Tell the model how to work in this project: tone, language, what to check. Every chat of the project gets them.')
                : h('div', {style: {display: 'grid', gap: 8}}, h('textarea', {'aria-label': 'Instructions', value: editing, maxLength: 16000, autoFocus: true, onChange: (e) => setEditing(e.target.value)}),
                  h('div', {className: 'vpj-bar'}, h('span', {className: 'vpj-grow'}), h('button', {onClick: () => setEditing(null)}, 'Cancel'), h('button', {className: 'vpj-primary', disabled: busy, onClick: () => void act({action: 'project.update', revision: project.revision, instructions: editing}).then((ok) => { if (ok) setEditing(null); })}, 'Save')))),
            h('section', {className: 'vpj-pane', 'aria-label': 'Files'},
              h('div', {className: 'vpj-pane-head'}, h('h2', {className: 'vpj-grow'}, 'Files'),
                h('label', {className: 'vpj-btn vpj-link', style: {border: 0}}, uploading ? 'Adding ' + uploading + '\u2026' : '+ Add', h('input', {type: 'file', multiple: true, hidden: true, disabled: !!uploading, onChange: (e) => { const list = e.target.files; if (list?.length) void add(list); e.target.value = ''; }}))),
              h('div', {className: 'vpj-cap', role: 'img', 'aria-label': share + '% of the room for project files'}, h('i', {style: {width: share + '%'}})),
              h('p', null, (used > 0 && share === 0 ? 'Under 1' : share) + '% of the room set aside for project files' + (used > budget ? '. The rest is read when needed.' : '')),
              !files ? h('p', null, 'Loading\u2026') : !shown.length ? h('p', {style: {marginTop: 8}}, 'Add documents, notes or data (text, Markdown, CSV, code, PDF). Every chat of the project reads them.') : shown.map((f) => h('div', {className: 'vpj-file', key: f.id},
                h('span', {className: 'vpj-ext'}, (f.filename.split('.').pop() || '').slice(0, 4).toUpperCase()),
                h('span', {className: 'vpj-fname', title: f.filename}, f.downloadUrl ? h('a', {href: f.downloadUrl, style: {color: 'inherit', textDecoration: 'none'}}, f.title) : f.title, h('div', {className: 'vpj-meta', style: {fontSize: 12}}, size(f.size) + (f.readable ? '' : ' \u00b7 not readable by the model'))),
                f.readable ? h('input', {type: 'checkbox', checked: f.inContext, title: 'Give this file to the project\'s chats', 'aria-label': 'Give ' + f.title + ' to the chats', disabled: busy, onChange: (e) => void act({action: 'knowledge.context', id: f.id, revision: f.revision, inContext: e.target.checked})}) : null,
                h('button', {className: 'vpj-link', 'aria-label': 'Remove ' + f.title, disabled: busy, onClick: () => { if (window.confirm('Remove ' + f.title + ' from the project?')) void act({action: 'artifact.remove', id: f.id, revision: f.revision}); }}, '\u00d7')))),
            h('section', {className: 'vpj-pane', 'aria-label': 'Memories'},
              h('div', {className: 'vpj-pane-head'}, h('h2', {className: 'vpj-grow'}, 'Memories'), h('button', {className: 'vpj-link', onClick: () => openKnowledge(project.id)}, 'Open')),
              h('p', null, view ? view.counts.memories + ' accepted' + (view.counts.review ? ', ' + view.counts.review + ' to review' : '') + '. Decisions and lessons from earlier chats, given when relevant.' : 'Loading\u2026')))));
    }
    function PinIcon({on}) {
      return h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: on ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round', 'aria-hidden': true}, h('path', {d: 'M9 4h6l-1 6 3 3v2H7v-2l3-3z'}), h('path', {d: 'M12 15v5', fill: 'none'}));
    }
    // Delete project, as the Claude app's: a dialog that says what goes and what stays, with the
    // project's name typed to confirm. Opened from a card's menu, the project page's menu and the
    // project settings (window.__vxDeleteProject(projectId, {onDone})).
    const DCSS = '.vdp-dim{position:fixed;inset:0;z-index:2147483000;background:rgba(15,16,20,.42);display:grid;place-items:center;padding:16px;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}.vdp{width:min(520px,100%);max-height:calc(100vh - 32px);overflow:auto;background:var(--dsw-alias-background-primary,#fff);color:var(--dsw-alias-text-primary,#202124);border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.28);padding:22px 24px}.vdp *{box-sizing:border-box}.vdp h1{font-size:19px;margin:0 0 8px;font-weight:600}.vdp p{margin:0 0 12px}.vdp-sub{color:var(--dsw-alias-text-secondary,#6b7280);font-size:13px}.vdp-list{margin:0 0 14px;padding:0 0 0 18px;display:grid;gap:3px}.vdp-box{border:1px solid var(--dsw-alias-border-primary,#e5e7eb);border-radius:12px;padding:10px 12px;margin:0 0 12px;display:grid;gap:8px}.vdp-box label{display:flex;gap:9px;align-items:flex-start;cursor:pointer}.vdp-box input{margin-top:3px}.vdp-h{font-weight:600;font-size:13px}.vdp code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--dsw-alias-background-secondary,#f3f4f6);padding:1px 5px;border-radius:5px;word-break:break-all}.vdp-name{width:100%;padding:8px 11px;border:1px solid var(--dsw-alias-border-primary,#d1d5db);border-radius:9px;font:inherit;background:transparent;color:inherit;margin-top:6px}.vdp-bar{display:flex;gap:8px;align-items:center;margin-top:16px;flex-wrap:wrap}.vdp-bar span{flex:1}.vdp button{font:inherit;border:1px solid var(--dsw-alias-border-primary,#d1d5db);background:transparent;color:inherit;border-radius:9px;padding:7px 14px;cursor:pointer}.vdp button:disabled{opacity:.45;cursor:default}.vdp .vdp-del{background:#d4483b;border-color:#d4483b;color:#fff;font-weight:500}.vdp-err{color:#d4483b;margin:8px 0 0}';
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    function DeleteProjectDialog({projectId, onClose, onDone}) {
      const [p, setP] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
      const [chats, setChats] = useState('keep'), [folder, setFolder] = useState(false), [typed, setTyped] = useState('');
      useEffect(() => { request('/projects').then((d) => { const found = (d.projects || []).find((x) => x.id === projectId); if (found) setP(found); else setError('This project is already gone.'); }).catch((e) => setError(e.message)); }, [projectId]);
      useEffect(() => { const key = (e) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [busy, onClose]);
      const run = async (input, done) => {
        setBusy(true); setError('');
        try { const r = await request('/act', input); window.dispatchEvent(new Event('vx-projects-changed')); done(r); }
        catch (e) { setError(e.message); } finally { setBusy(false); }
      };
      const sessions = p ? (p.sessionCount ?? p.chatCount ?? 0) : 0;
      const archiveChats = folder || chats === 'archive';
      const confirmed = p && typed.trim() === p.name.trim();
      const del = () => run({action: 'project.remove', projectId: p.id, revision: p.revision, chats: archiveChats ? 'archive' : 'keep', ...(folder ? {folder: true} : {})}, (r) => { onClose(); onDone?.(r); });
      return h('div', {className: 'vdp-dim', onPointerDown: (e) => { if (e.target === e.currentTarget && !busy) onClose(); }}, h('style', null, DCSS),
        h('div', {className: 'vdp', role: 'alertdialog', 'aria-modal': true, 'aria-label': 'Delete project', 'data-testid': 'delete-project'},
          h('h1', null, 'Delete project?'),
          !p ? h('p', {className: 'vdp-sub'}, error || 'Loading\u2026') : h(React.Fragment, null,
            h('p', null, 'This deletes \u201c', h('b', null, p.name), '\u201d from the harness. It can\u2019t be undone.'),
            h('div', {className: 'vdp-h'}, 'Deleted'),
            h('ul', {className: 'vdp-list'},
              h('li', null, 'Its instructions, ', plural(p.fileCount || 0, 'file', 'files'), ' and ', plural(p.memoryCount || 0, 'memory', 'memories'), ' (MEMORY.md included)'),
              h('li', null, 'Its project chat with the coordinator, its scheduled tasks and its settings')),
            sessions ? h('div', {className: 'vdp-box', role: 'radiogroup', 'aria-label': 'Its chats and threads'},
              h('div', {className: 'vdp-h'}, 'Its ' + plural(sessions, 'chat and thread', 'chats and threads')),
              h('label', null, h('input', {type: 'radio', name: 'vdp-chats', checked: !archiveChats, disabled: folder, onChange: () => setChats('keep'), 'data-testid': 'delete-project-keep'}), h('span', null, 'Keep them as ordinary chats', h('div', {className: 'vdp-sub'}, 'They stay in the side menu, without the project\u2019s instructions and files.'))),
              h('label', null, h('input', {type: 'radio', name: 'vdp-chats', checked: archiveChats, onChange: () => setChats('archive'), 'data-testid': 'delete-project-archive-chats'}), h('span', null, 'Archive them too', h('div', {className: 'vdp-sub'}, 'Running work stops. You can bring them back from the archive.')))) : null,
            p.owned ? h('div', {className: 'vdp-box'},
              h('label', null, h('input', {type: 'checkbox', checked: folder, onChange: (e) => setFolder(e.target.checked), 'data-testid': 'delete-project-folder'}),
                h('span', null, 'Also delete its folder from disk', h('div', {className: 'vdp-sub'}, h('code', null, p.root), ' and every file in it. Off: the folder stays.', folder && sessions ? ' Its chats are archived with it.' : ''))))
              : h('p', {className: 'vdp-sub'}, 'Its folder ', h('code', null, p.root), ' stays on disk: only folders the harness made for a project can be deleted from here.'),
            h('label', {className: 'vdp-sub', style: {display: 'block'}}, 'Type ', h('b', null, p.name), ' to confirm',
              h('input', {className: 'vdp-name', value: typed, autoFocus: true, 'aria-label': 'Project name to confirm', 'data-testid': 'delete-project-name', onChange: (e) => setTyped(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && confirmed && !busy) del(); }})),
            error ? h('p', {className: 'vdp-err', role: 'alert'}, error) : null,
            h('div', {className: 'vdp-bar'},
              !p.archivedAt ? h('button', {type: 'button', disabled: busy, 'data-testid': 'delete-project-archive', title: 'Out of the project list and the side menu, nothing removed. Unarchive it any time.', onClick: () => run({action: 'project.archive', projectId: p.id, archived: true}, () => { onClose(); onDone?.({archived: p.id}); })}, 'Archive instead') : null,
              h('span'),
              h('button', {type: 'button', disabled: busy, onClick: onClose}, 'Cancel'),
              h('button', {type: 'button', className: 'vdp-del', disabled: !confirmed || busy, 'data-testid': 'delete-project-confirm', onClick: del}, busy ? 'Deleting\u2026' : 'Delete project')))));
    }
    let deleteRoot = null;
    function openDeleteProject(projectId, options = {}) {
      if (!createRoot || !projectId) return false;
      let el = document.getElementById('vx-delete-project');
      if (!el) { el = document.createElement('div'); el.id = 'vx-delete-project'; document.body.append(el); }
      deleteRoot ??= createRoot(el);
      const close = () => deleteRoot?.render(null);
      deleteRoot.render(h(DeleteProjectDialog, {key: projectId + ':' + Date.now(), projectId, onClose: close, onDone: options.onDone}));
      return true;
    }
    function MoreIcon() { return h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true}, h('circle', {cx: 5, cy: 12, r: 1.8}), h('circle', {cx: 12, cy: 12, r: 1.8}), h('circle', {cx: 19, cy: 12, r: 1.8})); }
    // A card's menu, as the Claude app's project cards: pin, edit, settings, archive, delete.
    function CardMenu({project, busy, act, onEdit, onDeleted}) {
      const [open, setOpen] = useState(false);
      useEffect(() => {
        if (!open) return undefined;
        const away = (e) => { if (!e.target.closest?.('[data-card-menu="' + project.id + '"]')) setOpen(false); };
        const key = (e) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('pointerdown', away); window.addEventListener('keydown', key);
        return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key); };
      }, [open, project.id]);
      const item = (label, fn, props = {}) => h('button', {role: 'menuitem', type: 'button', disabled: busy, onClick: () => { setOpen(false); fn(); }, ...props}, label);
      const changed = () => window.dispatchEvent(new Event('vx-projects-changed'));
      return h('div', {'data-card-menu': project.id},
        h('button', {type: 'button', className: 'vpj-more', 'aria-label': 'Project actions for ' + project.name, 'aria-haspopup': 'menu', 'aria-expanded': open, title: 'More', 'data-testid': 'project-card-menu', onClick: () => setOpen(!open)}, h(MoreIcon)),
        open ? h('div', {className: 'vpj-menu-list vpj-cardmenu', role: 'menu'},
          item(project.pinnedAt ? 'Unpin from the sidebar' : 'Pin to the sidebar', () => void act({action: 'project.pin', projectId: project.id, pinned: !project.pinnedAt}).then(changed)),
          item('Edit details', onEdit),
          typeof window.__vxProjectSettings === 'function' ? item('Project settings', () => window.__vxProjectSettings(project.id, 'general')) : null,
          item(project.archivedAt ? 'Unarchive' : 'Archive', () => void act({action: 'project.archive', projectId: project.id, archived: !project.archivedAt}).then(changed)),
          h('div', {className: 'vpj-menu-sep', role: 'separator'}),
          item('Delete project', () => { if (!openDeleteProject(project.id, {onDone: onDeleted})) window.alert('Deleting needs a newer page: reload it.'); }, {className: 'vpj-danger', 'data-testid': 'project-card-delete'})) : null);
    }
    const projectChat = (id) => { try { return typeof window.__vxProjectChat === 'function' && window.__vxProjectChat(id) === true; } catch { return false; } };
    function ProjectsPage({openSession, newChat, openKnowledge, chatsOnly}) {
      const [data, setData] = useState(null), [openId, setOpenId] = useState(null), [dialog, setDialog] = useState(null), [query, setQuery] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
      const reload = useCallback(() => request('/projects').then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), []);
      useEffect(() => { void reload(); const timer = setInterval(() => { if (!document.hidden) void reload(); }, 30000); return () => clearInterval(timer); }, [reload]);
      const act = async (input) => {
        setBusy(true); setError('');
        try { const result = await request('/act', input); await reload(); return result || true; }
        catch (e) { setError(e.message); return false; } finally { setBusy(false); }
      };
      // A pinned project clicked in the sidebar (window.__vxProjectOpen, event vx-project-open).
      useEffect(() => {
        // With project-threads, a project opens on its project chat (window.__vxProjectChat answers
        // true when it takes it); window.__vxProjectPage set to the same id asks for this page instead.
        const take = () => { const id = window.__vxProjectOpen; if (!id) return; window.__vxProjectOpen = null; const page = window.__vxProjectPage === id; window.__vxProjectPage = null; if (!page && projectChat(id)) return; setOpenId(id); };
        take(); window.addEventListener('vx-project-open', take);
        return () => window.removeEventListener('vx-project-open', take);
      }, []);
      const project = data?.projects.find((p) => p.id === openId) || null;
      // Archived projects (project settings, Archive) are listed only on asking.
      const [archived, setArchived] = useState(false);
      const archivedCount = (data?.projects || []).filter((p) => p.archivedAt).length;
      const shown = (data?.projects || []).filter((p) => Boolean(p.archivedAt) === archived && (!query || (p.name + ' ' + (p.description || '')).toLowerCase().includes(query.toLowerCase())));
      return h('div', {className: 'vpj', 'data-testid': 'projects'}, h('style', null, PCSS), h('div', {className: 'vpj-wrap'},
        error ? h('div', {className: 'vpj-notice error', role: 'alert'}, error) : null,
        project ? h(ProjectView, {key: project.id, project, budget: data.filesBudget || 80000, busy, onBack: () => setOpenId(null), onAct: act, openSession, newChat, openKnowledge, chatsOnly, reloadList: reload, onEdit: () => setDialog({initial: project})})
          : h('div', null,
            h('div', {className: 'vpj-head'}, h('div', null, h('h1', null, 'Projects'), h('p', {className: 'vpj-sub'}, 'Chats grouped with their own instructions and files.')), h('button', {className: 'vpj-primary vpj-new', onClick: () => setDialog({})}, '+ New project')),
            h('input', {className: 'vpj-search', type: 'search', placeholder: 'Search projects', 'aria-label': 'Search projects', value: query, onChange: (e) => setQuery(e.target.value)}),
            !data ? h('div', {className: 'vpj-empty'}, error ? 'Projects could not load.' : 'Loading\u2026')
              : !data.projects.length ? h('div', {className: 'vpj-empty'}, h('h2', null, 'No project yet'), h('p', null, 'Create one to keep chats together with instructions and files the model reads.'))
              : !shown.length ? h('div', {className: 'vpj-empty'}, archived ? 'No archived project matches.' : 'No project matches.')
              : h('div', {className: 'vpj-grid'}, shown.map((p) => h('div', {key: p.id, className: 'vpj-cardbox'}, h('button', {className: 'vpj-card', onClick: () => { if (!projectChat(p.id)) setOpenId(p.id); }},
                h(Tile, {project: p}), h('div', {className: 'vpj-card-text'}, h('div', {className: 'vpj-name'}, p.name), h('div', {className: 'vpj-meta vpj-phone-meta'}, 'Last active ' + ago(p.lastActiveAt))),
                h('div', {className: 'vpj-desc'}, p.description || (p.git ? 'Repository \u00b7 ' + p.root : '')),
                h('div', {className: 'vpj-meta'}, [((n) => n + (n === 1 ? ' chat' : ' chats'))(chatsOnly ? p.chatCount : (p.sessionCount ?? p.chatCount)), p.fileCount + (p.fileCount === 1 ? ' file' : ' files'), p.memoryCount ? p.memoryCount + (p.memoryCount === 1 ? ' memory' : ' memories') : ''].filter(Boolean).join(' \u00b7 '))),
                h('button', {className: 'vpj-pin', 'aria-label': p.pinnedAt ? 'Unpin from the sidebar' : 'Pin to the sidebar', 'aria-pressed': !!p.pinnedAt, title: p.pinnedAt ? 'Unpin from the sidebar' : 'Pin to the sidebar', disabled: busy, onClick: () => void act({action: 'project.pin', projectId: p.id, pinned: !p.pinnedAt}).then(() => window.dispatchEvent(new Event('vx-projects-changed')))}, h(PinIcon, {on: !!p.pinnedAt})),
                h(CardMenu, {project: p, busy, act, onEdit: () => setDialog({initial: p}), onDeleted: () => void reload()})))),
            archivedCount || archived ? h('div', {style: {marginTop: 18}}, h('button', {className: 'vpj-link', 'data-testid': 'projects-archived', onClick: () => setArchived(!archived)}, archived ? 'Back to projects' : 'Archived (' + archivedCount + ')')) : null),
        dialog ? h(ProjectDialog, {initial: dialog.initial, busy, onClose: () => setDialog(null), onSave: async (v) => {
          const result = dialog.initial ? await act({action: 'project.update', projectId: dialog.initial.id, revision: dialog.initial.revision, ...v}) : await act({action: 'project.new', ...v});
          if (result) { setDialog(null); if (!dialog.initial && result.project) setOpenId(result.project.id); }
        }}) : null));
    }
    // ------------------------------------------------------------ the sidebar's Pinned projects
    // As the Claude app's side menu: pinned projects on top (a click opens the project, where its
    // sessions are), and in Code mode the tree leaves out the code sessions that belong to a project.
    // dsh has no slot above its session tree, so the list is an element placed before
    // [data-slot="sidebar.workspaces"], and the tree is filtered with a stylesheet by dsh's row keys
    // (as plugins/chat does). If dsh renames those, the list or the filter goes missing, nothing breaks.
    const SCSS = '.vpp{padding:4px 8px 6px}.vpp-head{display:flex;align-items:center;width:100%;border:0;background:none;color:var(--dsw-alias-label-secondary,#9a9aa3);font:inherit;font-size:13px;padding:6px 8px;cursor:pointer;border-radius:8px}.vpp-head:hover{color:var(--dsw-alias-label-primary,#ddd)}.vpp-head span{flex:1;text-align:left}.vpp-row{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;color:var(--dsw-alias-label-primary,#ddd);font:inherit;font-size:14px;height:32px;padding:0 8px;border-radius:8px;cursor:pointer;text-align:left}.vpp-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}.vpp-row[aria-current=true]{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.2))}.vpp-row b{font-weight:400;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vpp-tile{width:20px;height:20px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;flex:none;color:#333}.vpp-run{width:10px;height:10px;border:2px solid #4d6bfe;border-right-color:transparent;border-radius:50%;animation:vpp-spin .8s linear infinite;flex:none}@keyframes vpp-spin{to{transform:rotate(360deg)}}.vpp-more{border:0;background:none;color:var(--dsw-alias-label-secondary,#9a9aa3);font:inherit;font-size:13px;padding:4px 8px;cursor:pointer}[class*="_collapsed"] .vpp{display:none}';
    const PINNED_SHOWN = 5;
    function serviceOf(ctx, name) {
      try { const value = ctx?.reflect?.get?.(name); if (value != null) return value; } catch { /* direct read below */ }
      try { return ctx?.[name] ?? null; } catch { return null; }
    }
    const snapshotOf = (store) => { try { return store?.list?.getSnapshot?.() ?? null; } catch { return null; } };
    const subscribeTo = (store, fn) => { try { return store?.list?.subscribe?.(fn) ?? (() => {}); } catch { return () => {}; } };
    /** Stylesheet hiding, in Code mode, code sessions in a pinned project, the projects' own folders, and workspaces left with nothing else. */
    function hideRules(all, sessions, workspaces) {
      // Only pinned projects take their sessions out of the tree: their Pinned row leads to them.
      // A project that is not pinned leaves its sessions where they were, so none goes out of reach.
      const projects = (all || []).filter((p) => p.pinnedAt);
      const inProject = new Set(); for (const p of projects) for (const id of p.sessionIds || []) inProject.add(id);
      const byId = sessions?.byId ?? {};
      const isChat = (id) => byId[id]?.projectionValues?.agentPreset === 'chat';
      const key = (kind, id) => '[data-row-key="' + kind + ':' + window.CSS.escape(String(id)) + '"]';
      const hide = [];
      for (const id of inProject) if (byId[id] && !isChat(id)) hide.push(key('session', id));
      const roots = new Set(projects.map((p) => p.root).filter(Boolean));
      for (const item of workspaces?.items ?? []) {
        const ids = item.sessionIds ?? [];
        // A project's own folder: everything in it is the project's, opened from Pinned or Projects.
        if (roots.has(item.path)) { hide.push('[class*="_groupSection"]:has(' + key('workspace', item.workspaceId) + ')'); continue; }
        if (ids.some((id) => inProject.has(id) && !isChat(id)) && ids.every((id) => isChat(id) || inProject.has(id))) hide.push('[class*="_groupSection"]:has(' + key('workspace', item.workspaceId) + ')');
      }
      return hide.length ? hide.map((x) => 'html:not([data-vx-mode=chat]) ' + x).join(',\n') + '{display:none!important}' : '';
    }
    function mountPinned(ctx) {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
      const style = document.createElement('style'); style.textContent = SCSS;
      const filter = document.createElement('style');
      document.head.append(style, filter);
      const box = document.createElement('div'); box.className = 'vpp'; box.setAttribute('data-testid', 'pinned-projects');
      let projects = [], open = true, all = false, current = null, live = true;
      try { open = localStorage.getItem('vx.pinned-open') !== 'false'; } catch { /* per page */ }
      const sessions = serviceOf(ctx, 'sessions'), workspaces = serviceOf(ctx, 'workspaces');
      const refilter = () => { try { filter.textContent = hideRules(projects, snapshotOf(sessions), snapshotOf(workspaces)); } catch (e) { console.warn('project-memory: sidebar filter', e); } };
      const openProject = (id) => { current = id; window.__vxProjectOpen = id; ctx.layout.selectPanel('projects'); setTimeout(() => window.dispatchEvent(new Event('vx-project-open')), 50); paint(); };
      const paint = () => {
        const running = new Set(); const byId = snapshotOf(sessions)?.byId ?? {};
        for (const [id, s] of Object.entries(byId)) if (s?.running || s?.status === 'running') running.add(id);
        const pinned = projects.filter((p) => p.pinnedAt).sort((a, b) => String(a.pinnedAt).localeCompare(String(b.pinnedAt)));
        box.replaceChildren();
        box.hidden = !pinned.length;
        if (!pinned.length) return;
        const head = document.createElement('button'); head.type = 'button'; head.className = 'vpp-head'; head.setAttribute('aria-expanded', String(open));
        head.innerHTML = '<span>Pinned</span>' + (open ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 15 6-6 6 6"/></svg>' : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>');
        head.addEventListener('click', () => { open = !open; try { localStorage.setItem('vx.pinned-open', String(open)); } catch { /* per page */ } paint(); });
        box.append(head);
        if (!open) return;
        const shown = all || pinned.length <= PINNED_SHOWN + 1 ? pinned : pinned.slice(0, PINNED_SHOWN);
        for (const p of shown) {
          const row = document.createElement('button'); row.type = 'button'; row.className = 'vpp-row'; row.title = p.name;
          row.setAttribute('aria-current', String(current === p.id)); row.dataset.projectId = p.id;
          const tile = document.createElement('span'); tile.className = 'vpp-tile'; tile.style.background = p.color || '#eceef1'; tile.textContent = p.icon || (p.name || '?').slice(0, 1).toUpperCase();
          const name = document.createElement('b'); name.textContent = p.name;
          row.append(tile, name);
          if ((p.sessionIds || []).some((id) => running.has(id))) { const r = document.createElement('span'); r.className = 'vpp-run'; r.setAttribute('aria-label', 'running'); row.append(r); }
          row.addEventListener('click', () => openProject(p.id));
          box.append(row);
        }
        if (pinned.length > PINNED_SHOWN + 1) {
          const more = document.createElement('button'); more.type = 'button'; more.className = 'vpp-more'; more.textContent = all ? 'Show less' : 'Show more';
          more.addEventListener('click', () => { all = !all; paint(); });
          box.append(more);
        }
      };
      const load = () => request('/projects').then((d) => { if (!live) return; projects = d.projects || []; paint(); refilter(); }).catch(() => {});
      let timer = null;
      const soon = () => { clearTimeout(timer); timer = setTimeout(load, 1500); };
      const unsubscribe = [subscribeTo(sessions, () => { refilter(); soon(); }), subscribeTo(workspaces, refilter)];
      const every = setInterval(() => { if (!document.hidden) void load(); }, 30000);
      window.addEventListener('vx-projects-changed', load);
      const place = () => {
        const tree = document.querySelector('[data-slot="sidebar.workspaces"]');
        if (tree && box.nextElementSibling !== tree) tree.before(box);
      };
      let queued = false;
      const observer = new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; place(); }); });
      observer.observe(document.body, {childList: true, subtree: true});
      place(); void load();
      return () => {
        live = false; observer.disconnect(); clearInterval(every); clearTimeout(timer);
        window.removeEventListener('vx-projects-changed', load);
        for (const off of unsubscribe) off();
        box.remove(); style.remove(); filter.remove();
      };
    }
    function ProjectsIcon() { return h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round'}, h('path', {d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'})); }
    function Icon() { return h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7}, h('path', {d: 'M4 4h6a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H4zM13 7a3 3 0 0 1 3-3h4v14h-3a4 4 0 0 0-4 3'})); }
    function apply(ctx) {
      const openSession = (id) => ctx.uiWorkspace.openSession(id);
      // Project settings (Advanced) opens the same dialog; a deleted project leaves for the Projects page.
      window.__vxDeleteProject = (projectId, options = {}) => openDeleteProject(projectId, {onDone: (r) => { if (r?.deleted) { try { ctx.layout.selectPanel('projects'); } catch { /* stays */ } } options.onDone?.(r); }});
      const chatModeOff = () => { try { return JSON.parse(document.querySelector('meta[name="harness-switched-off"]')?.content || '[]').includes('Chat mode'); } catch { return false; } };
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({name: 'sidebar.panellist', id: 'project-memory', order: 12, label: () => 'Knowledge'}, Icon));
      ctx.slots.inject('main', () => ctx.slots.register({name: 'main', key: 'project-memory', inject: () => ({openSession, openPanel: (id) => ctx.layout.selectPanel(id), newChat: (workspaceId) => ctx.uiWorkspace.startSession(workspaceId)})}, Page));
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({name: 'sidebar.panellist', id: 'projects', order: 9, label: () => 'Projects'}, ProjectsIcon));
      ctx.slots.inject('main', () => ctx.slots.register({name: 'main', key: 'projects', inject: () => ({openSession, chatsOnly: !chatModeOff(),
        // A project chat is a chat (plugins/chat): the `chat` preset, no shell or files. When an admin
        // turned Chat mode off (the gate lists its marker in a meta tag), it starts in the default preset.
        newChat: (workspaceId, prompt) => ctx.uiWorkspace.startSession(workspaceId, {...(chatModeOff() ? {} : {agentPreset: 'chat'}), ...(prompt ? {prompt, whenDraftExists: 'replace'} : {})}),
        openKnowledge: (projectId) => { window.__vxKnowledgeOpen = {projectId, kind: 'memory', id: ''}; ctx.layout.selectPanel('project-memory'); setTimeout(() => window.dispatchEvent(new Event('vx-knowledge-open')), 50); }})}, ProjectsPage));
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({name: 'conversation.input.dock', id: 'project-memory-defaults', order: 14}, createProjectDefaults(ctx)));
      if (typeof ctx.effect === 'function') ctx.effect(() => mountPinned(ctx), 'project-memory: pinned projects');
    }
    return {inject: ['slots', 'uiWorkspace', 'layout', 'sessions', 'workspaces'], apply};
  },
});
