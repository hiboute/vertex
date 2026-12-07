window.__ModuleLoader__.load({
  id: '@vertex-harness/missions',
  factory: (require) => {
    const React = require('react'), h = React.createElement;
    const { useState, useEffect, useCallback, useRef, useMemo } = React;
    const CSS = `.vm-page{height:100%;overflow:auto;color:var(--dsw-alias-text-primary,inherit);background:var(--dsw-alias-bg-base,transparent);padding:24px;box-sizing:border-box}.vm-wrap{max-width:1080px;margin:auto}.vm-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.vm-between{justify-content:space-between}.vm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;margin:18px 0}.vm-card,.vm-editor{border:1px solid var(--dsw-alias-border-default,#8885);border-radius:12px;padding:18px;margin:12px 0}.vm-page button,.vm-page input,.vm-page select,.vm-page textarea{font:inherit;color:inherit}.vm-page button{border:1px solid var(--dsw-alias-border-default,#8886);border-radius:7px;padding:7px 12px;background:var(--dsw-alias-bg-raised,transparent);cursor:pointer}.vm-page button:disabled{opacity:.5;cursor:default}.vm-page button[aria-pressed=true]{background:var(--dsw-alias-text-primary,#555);color:var(--dsw-alias-bg-base,#fff)}.vm-page input,.vm-page select,.vm-page textarea{box-sizing:border-box;padding:9px;border:1px solid var(--dsw-alias-border-default,#8886);border-radius:6px;background:var(--dsw-alias-bg-base,transparent);width:100%}.vm-page textarea{min-height:90px;resize:vertical}.vm-page label{display:block;margin:10px 0}.vm-page label>span{display:block;margin-bottom:5px;font-size:13px}.vm-muted{opacity:.7;font-size:13px}.vm-error{color:#d43c3c;padding:12px;border:1px solid #d43c3c66;border-radius:8px}.vm-badge{font-size:12px;border:1px solid var(--dsw-alias-border-default,#8886);border-radius:20px;padding:3px 8px}.vm-page pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}.vm-page h2,.vm-page h3{margin:8px 0}.vm-page details{margin:12px 0}.vm-split{display:grid;grid-template-columns:1fr 1fr;gap:12px}.vm-note{padding:10px;border-left:3px solid #8886}.vm-page small{display:block;opacity:.75}.vm-page label.vm-check{display:flex;gap:8px;align-items:center}.vm-page label.vm-check>input{width:auto;margin:0}.vm-page label.vm-check>span{margin:0;font-size:inherit}.vm-bar{height:6px;border-radius:4px;background:var(--dsw-alias-border-default,#8884);overflow:hidden;margin:10px 0 4px}.vm-bar>i{display:block;height:100%;border-radius:4px;background:var(--dsw-alias-brand-primary,#4d6bfe)}.vm-bar[data-level=warning]>i{background:var(--dsw-alias-state-warn-primary,#d9a13b)}.vm-bar[data-level=exhausted]>i{background:var(--dsw-alias-state-error-primary,#d43c3c)}.vm-scroll{overflow-x:auto}.vm-table{width:100%;border-collapse:collapse;font-size:13px}.vm-table th,.vm-table td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-default,#8884);vertical-align:top}.vm-table tr[data-differs=true]>td{background:rgba(217,161,59,.14)}.vm-table td>div{margin:2px 0}.vm-weeks td,.vm-weeks th{vertical-align:bottom;white-space:nowrap}.vm-wbar{display:block;width:22px;background:currentColor;opacity:.5;border-radius:2px 2px 0 0;margin-bottom:2px}.vm-page .vm-table th>button.vm-sort{border:0;padding:0;background:none;font-weight:inherit;white-space:nowrap}@media(max-width:640px){.vm-page{padding:12px}.vm-split{grid-template-columns:1fr}.vm-card,.vm-editor{padding:12px}}`;
    // The time zone of this device, sent with each reading: the runs per day of the numbers are this person's days.
    const ZONE = (() => { try { return String(Intl.DateTimeFormat().resolvedOptions().timeZone || '').slice(0, 64); } catch { return ''; } })();
    // The one place for the rule: whatever was asked of a run that was removed (404 "No such run."), the person reads "This run is gone.".
    const goneRun = (response, data) => response.status === 404 && data?.error === 'No such run.';
    async function request(path, body) {
      const response = await fetch(path, { credentials: 'same-origin', ...(body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) } : ZONE ? { headers: { 'x-time-zone': ZONE } } : {}) });
      // An answer that is not JSON (a page from what stands in front of the harness while it restarts) is said by its status.
      const data = await response.json().catch(() => null); if (!response.ok || !data) throw goneRun(response, data) ? Object.assign(new Error('This run is gone.'), { gone: true }) : new Error(data?.error ?? (response.ok ? 'The answer could not be read.' : `HTTP ${response.status}`)); return data;
    }
    const field = (label, value, change, props = {}) => h('label', null, h('span', null, label), h(props.multiline ? 'textarea' : 'input', { value: value ?? '', onChange: (e) => change(e.target.value), ...props }));
    const select = (label, value, change, options) => h('label', null, h('span', null, label), h('select', { 'aria-label': label, value, onChange: (e) => change(e.target.value) }, options.map(([v, label]) => h('option', { key: v, value: v }, label))));
    const button = (label, onClick, disabled = false) => h('button', { type: 'button', onClick, disabled }, label);
    const badge = (value) => h('span', { className: 'vm-badge' }, value ?? 'unknown');
    // A budget against what was used: a small bar, the numbers, and what the bar cannot see.
    function Budget({ use }) {
      if (!use) return null;
      const width = Math.min(100, use.percent);
      return h('div', { className: 'vm-budget' },
        h('div', { className: 'vm-bar', 'data-level': use.level, role: 'progressbar', 'aria-label': 'Budget used', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': width }, h('i', { style: { width: `${width}%` } })),
        h('p', { className: 'vm-muted' }, `Budget: ${use.text} (${use.percent}%).`, use.paused ? ' Paused on budget.' : use.level === 'warning' ? ' Over 80 percent.' : use.level === 'exhausted' ? ' Used up.' : '',
          use.untracked ? ` The model reported no tokens for ${use.untracked === 1 ? 'one step' : `${use.untracked} steps`}: only time was counted there.` : ''));
    }
    const whole = (v) => (v === '' ? null : Number(v));
    // Hands a text to the browser as a file to save.
    function download(name, text, type) {
      const url = URL.createObjectURL(new Blob([text], { type })), link = document.createElement('a');
      link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    const myZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
    // A set time in the mission's own zone, and in the reader's when it differs.
    function nextRunText(recurrence) {
      if (!recurrence?.enabled || !recurrence.nextRunAt) return '';
      const at = new Date(recurrence.nextRunAt), zone = recurrence.rule?.timeZone;
      let there = ''; try { there = at.toLocaleString(undefined, { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { there = at.toLocaleString(); }
      return `Next run: ${there} (${zone})${zone !== myZone() ? `, which is ${at.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} for you` : ''}.`;
    }
    const DAYS = [['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday'], ['7', 'Sunday']];
    // The schedule of a mission: off until the person turns it on.
    function Schedule({ mission: m, action }) {
      const r = m.recurrence, start = () => ({ enabled: r?.enabled === true, kind: r?.rule?.kind ?? 'daily', time: r?.rule?.time ?? '09:00', weekday: String(r?.rule?.weekdays?.[0] ?? 1), timeZone: r?.rule?.timeZone ?? myZone() });
      const [form, setForm] = useState(start), set = (patch) => setForm((f) => ({ ...f, ...patch }));
      useEffect(() => { setForm(start()); }, [r?.enabled, r?.rule?.kind, r?.rule?.time, r?.rule?.timeZone, r?.rule?.weekdays?.[0]]);
      const save = () => action({ action: 'mission.schedule', id: m.id, revision: m.revision, enabled: form.enabled, kind: form.kind, time: form.time, timeZone: form.timeZone, ...(form.kind === 'weekly' ? { weekday: Number(form.weekday) } : {}) });
      return h('details', { className: 'vm-card', 'data-testid': 'schedule' }, h('summary', null, `Schedule: ${r?.enabled ? r.label : 'off'}`),
        r?.enabled ? h('p', { 'data-testid': 'next-run' }, h('strong', null, nextRunText(r))) : null,
        h('p', { className: 'vm-muted' }, 'A scheduled mission starts by itself at the set time, while your harness runs. If its last run is not finished, it is not started again. If the harness was not running at the set time, one run is started when it is back, however many times were missed. The budget of the mission applies to each run.'),
        h('label', { className: 'vm-check' }, h('input', { type: 'checkbox', checked: form.enabled, onChange: (e) => set({ enabled: e.target.checked }) }), h('span', null, 'Start this mission by itself')),
        h('div', { className: 'vm-split' }, select('Rhythm', form.kind, (kind) => set({ kind }), [['daily', 'Every day'], ['weekly', 'Every week']]), form.kind === 'weekly' ? select('Day', form.weekday, (weekday) => set({ weekday }), DAYS) : null),
        h('div', { className: 'vm-split' }, field('Time', form.time, (time) => set({ time }), { type: 'time', required: true }), field('Time zone', form.timeZone, (timeZone) => set({ timeZone }), { placeholder: 'Europe/Paris' })),
        h('div', { className: 'vm-row' }, button('Save schedule', save), button('Use my time zone', () => set({ timeZone: myZone() }))),
        r?.last ? h('p', { className: 'vm-muted' }, `Last set time, ${new Date(r.last.scheduledAt).toLocaleString()}: ${r.last.note}`) : null);
    }
    // Which model ran each attempt of a step, and how each ended. Shown once there is something to compare.
    function Attempts({ step }) {
      const rows = step.history ?? [];
      if (rows.length < 2 && !rows.some((a) => a.automatic)) return null;
      return h('div', { className: 'vm-muted', 'data-testid': 'attempts' }, rows.map((a, i) => h('p', { key: i, style: { margin: '4px 0' } }, `Attempt ${a.attempt}${a.automatic ? ' (automatic retry)' : ''}: ${a.model ? a.model.name ?? a.model.model : 'default model'}, ${a.outcome}${a.reason ? `. ${a.reason}` : ''}`)));
    }
    function Checks({ value, onChange }) {
      const update = (i, patch) => onChange(value.map((c, n) => n === i ? { ...c, ...patch } : c));
      return h('details', { open: value.length > 0 }, h('summary', null, `Acceptance checks (${value.length})`), h('p', { className: 'vm-muted' }, 'Checks run independently of the agent. No checks means an unverified outcome.'),
        value.map((c, i) => h('div', { className: 'vm-card', key: c.id }, field('Name', c.label, (label) => update(i, { label })),
          select('Check', c.kind, (kind) => update(i, { kind }), [['file_exists', 'File exists'], ['file_contains', 'File contains text'], ['git_clean', 'Git worktree is clean'], ['http_status', 'HTTP endpoint answers'], ['json_equals', 'JSON value equals'], ['sha256', 'File hash matches'], ...(c.kind === 'github_issue' ? [['github_issue', c.task ? 'Issue checklist item is ticked' : 'Issue closed by a merged pull request']] : []), ...(c.kind === 'github_pr' ? [['github_pr', 'Pull request']] : [])]),
          ['file_exists', 'file_contains', 'json_equals', 'sha256'].includes(c.kind) ? field('Relative file path', c.path, (path) => update(i, { path })) : null,
          c.kind === 'file_contains' ? field('Expected text', c.contains, (contains) => update(i, { contains })) : null,
          c.kind === 'sha256' ? field('SHA-256', c.sha256, (sha256) => update(i, { sha256 })) : null,
          c.kind === 'http_status' ? h('div', { className: 'vm-split' }, field('URL', c.url, (url) => update(i, { url })), field('Expected status', c.status ?? 200, (status) => update(i, { status: Number(status) }), { type: 'number' })) : null,
          c.kind === 'json_equals' ? h('div', null, field('JSON pointer, e.g. /version', c.pointer ?? '', (pointer) => update(i, { pointer })), field('Expected string value', c.equals ?? '', (equals) => update(i, { equals }))) : null,
          button('Remove check', () => onChange(value.filter((_, n) => n !== i))))),
        button('Add check', () => onChange([...value, { id: `c-${Date.now()}`, label: 'Expected output', kind: 'file_exists', path: '' }])));
    }
    function Receipt({ receipt }) {
      if (!receipt) return null;
      return h('details', null, h('summary', null, `Evidence: ${receipt.status} · ${new Date(receipt.checkedAt).toLocaleString()}`), !receipt.checks?.length ? h('p', null, 'No acceptance checks were configured.') : null,
        (receipt.checks ?? []).map((c) => h('div', { key: c.id, className: 'vm-note' }, h('strong', null, c.label), ' ', badge(c.status), h('pre', null, JSON.stringify(c.evidence, null, 2)))));
    }
    const ROLE_OPTIONS = [['', 'No role'], ['planner', 'Planner: writes the plan, changes nothing'], ['coder', 'Builder: follows the plan'], ['reviewer', 'Reviewer: checks the work and gives a verdict']];
    const modelKey = (m) => (m ? `${m.provider} :: ${m.model}` : '');
    function Steps({ value, onChange, workspaces, models = [] }) {
      const update = (i, patch) => onChange(value.map((s, n) => n === i ? { ...s, ...patch } : s));
      return h('div', null, value.map((s, i) => h('div', { className: 'vm-card', key: s.id },
        h('div', { className: 'vm-row vm-between' }, h('strong', null, `Step ${i + 1}`), button('Remove', () => onChange(value.filter((_, n) => n !== i)))),
        h('div', { className: 'vm-split' }, field('Step ID', s.id, (id) => update(i, { id })), field('Title', s.title, (title) => update(i, { title }))),
        field('Instructions (inputs use {{name}})', s.prompt, (prompt) => update(i, { prompt }), { multiline: true }),
        field('Depends on step IDs, separated by commas', (s.dependsOn ?? []).join(', '), (v) => update(i, { dependsOn: v.split(',').map((s) => s.trim()).filter(Boolean) })),
        select('Workspace', s.workspaceId ?? '', (workspaceId) => update(i, { workspaceId: workspaceId || null }), [['', 'Default workspace'], ...workspaces.map((w) => [w.id, w.title ?? w.path])]),
        h('div', { className: 'vm-split' }, select('Role', s.role ?? '', (role) => update(i, { role: role || undefined }), ROLE_OPTIONS),
          select('Model', modelKey(s.model), (v) => update(i, { model: v ? { provider: v.split(' :: ')[0], model: v.split(' :: ').slice(1).join(' :: ') } : null }), [['', 'Default model'], ...models.map((m) => [modelKey(m), m.name && m.name !== m.model ? `${m.name} (${m.provider})` : `${m.model} (${m.provider})`]), ...(s.model && !models.some((m) => modelKey(m) === modelKey(s.model)) ? [[modelKey(s.model), `${s.model.model} (not offered now)`]] : [])])),
        h('label', { className: 'vm-check' }, h('input', { type: 'checkbox', checked: s.waitForGo === true, onChange: (e) => update(i, { waitForGo: e.target.checked, ...(e.target.checked ? {} : { waitLimitMinutes: null, waitDefault: null, waitEarlyMinutes: null }) }) }), h('span', null, 'Wait for me before this step')),
        s.waitForGo ? h('div', null, field('End the wait after, in minutes (optional)', s.waitLimitMinutes ?? '', (v) => update(i, { waitLimitMinutes: whole(v), ...(whole(v) ? {} : { waitDefault: null, waitEarlyMinutes: null }) }), { type: 'number', min: 1, step: 1 }), s.waitLimitMinutes ? field('Tell me again before the end, minutes before (optional)', s.waitEarlyMinutes ?? '', (v) => update(i, { waitEarlyMinutes: whole(v) }), { type: 'number', min: 1, step: 1, placeholder: 'Usual: 10 minutes before, or a fifth of a short wait' }) : null, s.waitLimitMinutes ? select('If nobody answers in time', s.waitDefault === 'go' ? 'go' : 'stop', (v) => update(i, { waitDefault: v === 'go' ? 'go' : null }), [['stop', 'Stop: the run ends, and the step is not started'], ['go', 'Go: the step starts by itself']]) : null, h('p', { className: 'vm-muted' }, 'The run stops before this step and shows "Waiting for you" with what the step is about to do. You are notified, and you say Go or Stop. Waiting does not count against the time budget. With a limit, a wait nobody answered ends by itself with the answer you choose here: Stop (the run ends) or Go (the step starts). Without one, it waits until you answer. Shortly before the limit you are told once more: 10 minutes before, or a fifth of a wait shorter than 50 minutes, unless you set the minutes here (less than the wait is long). A wait shorter than 5 minutes has no such notice.')) : null,
        field('Capability profile ID (optional)', s.capabilityProfileId ?? '', (v) => update(i, { capabilityProfileId: v || null })),
        field('Execution environment ID (optional)', s.environmentId ?? '', (v) => update(i, { environmentId: v || null })),
        h(Checks, { value: s.checks ?? [], onChange: (checks) => update(i, { checks }) }))),
        button('Add step', () => onChange([...value, { id: `step-${value.length + 1}`, title: `Step ${value.length + 1}`, prompt: '', dependsOn: [], checks: [] }])));
    }
    function MissionEditor({ initial, workspaces, models, save, close }) {
      const same = (a, b) => (a ?? null) === (b ?? null);
      // A mission saved without steps got one step made from its objective. It is edited through the objective again, or a changed objective would not reach the agent.
      const only = initial?.steps?.length === 1 ? initial.steps[0] : null, plain = only && only.id === 'work' && only.prompt === initial.objective && !only.role && !only.model && !only.waitForGo && !(only.dependsOn ?? []).length
        // A step with settings of its own (another environment, workspace or profile, or its own checks) is kept as it is.
        && same(only.environmentId, initial.environmentId) && same(only.capabilityProfileId, initial.capabilityProfileId) && same(only.workspaceId, initial.workspaceId) && same(only.cwd, initial.cwd) && JSON.stringify(only.checks ?? []) === JSON.stringify(initial.checks ?? []);
      const [form, setForm] = useState(initial ? { ...initial, steps: plain ? [] : initial.steps } : { title: '', objective: '', kind: 'task', checks: [], steps: [] });
      const set = (patch) => setForm((f) => ({ ...f, ...patch })), cloud = (models ?? []).find((m) => m.provider === 'second');
      return h('form', { className: 'vm-editor', onSubmit: (e) => { e.preventDefault(); save(form); } }, h('h2', null, initial ? 'Edit mission' : 'New mission'),
        field('Title', form.title, (title) => set({ title }), { required: true }), field('Objective and deliverables', form.objective, (objective) => set({ objective }), { multiline: true, required: true }),
        select('Type', form.kind, (kind) => set({ kind }), [['task', 'Task'], ['incident', 'Incident investigation'], ['drift', 'Infrastructure drift']]),
        select('Workspace', form.workspaceId ?? '', (workspaceId) => set({ workspaceId: workspaceId || null }), [['', 'Default workspace'], ...workspaces.map((w) => [w.id, w.title ?? w.path])]),
        h('div', { className: 'vm-split' }, field('Budget in minutes (optional)', form.budget?.minutes ?? '', (v) => set({ budget: { ...form.budget, minutes: whole(v) } }), { type: 'number', min: 1, step: 1 }), field('Budget in tokens (optional)', form.budget?.tokens ?? '', (v) => set({ budget: { ...form.budget, tokens: whole(v) } }), { type: 'number', min: 1, step: 1 })),
        h('p', { className: 'vm-muted' }, 'With a budget, a warning is recorded at 80 percent, and at 100 percent the run stops before its next step and waits for you. Minutes count while steps run. Tokens count when the model reports them.'),
        h('label', { className: 'vm-check' }, h('input', { type: 'checkbox', checked: form.retryOnSecond === true, onChange: (e) => set({ retryOnSecond: e.target.checked }) }), h('span', null, 'Retry once on the cloud model')),
        h('p', { className: 'vm-muted' }, cloud ? `When a step fails or the reviewer rejects the work, it is done again once on ${cloud.name ?? cloud.model}. Never more than once per step, and the budget still applies.` : 'When a step fails or the reviewer rejects the work, it is done again once on the cloud model. No cloud model is offered right now, so nothing would be retried.'),
        h(Checks, { value: form.checks ?? [], onChange: (checks) => set({ checks }) }),
        h('details', { open: (form.steps ?? []).length > 0 }, h('summary', null, 'Break into dependent steps'), h('p', { className: 'vm-muted' }, 'Leave empty to run the objective as one step.'), h(Steps, { value: form.steps ?? [], onChange: (steps) => set({ steps }), workspaces, models })),
        h('div', { className: 'vm-row' }, h('button', { type: 'submit' }, 'Save mission'), button('Cancel', close)));
    }
    // The numbers of each mission over the last 30 days. The server computes them
    // once per change; the page sorts them again only when they or the order change.
    const NUMBER_COLUMNS = [['title', 'Mission'], ['runs', 'Runs'], ['rate', 'Ended verified'], ['medianMs', 'Median time'], ['tokens', 'Tokens']];
    function sortRows(rows, key, descending) {
      const name = (a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id));
      return [...rows].sort((a, b) => {
        if (key === 'title') return (descending ? -1 : 1) * name(a, b);
        const x = a[key], y = b[key];
        // A number that is not known comes last in both directions.
        if (x === null || y === null) return x === y ? name(a, b) : x === null ? 1 : -1;
        return (descending ? y - x : x - y) || name(a, b);
      });
    }
    // The runs of each day as small bars, the oldest day on the left. The sentence the server wrote says the same to a screen reader.
    function Trend({ trend }) {
      const counts = Array.isArray(trend?.counts) ? trend.counts.slice(0, 60) : [];
      if (!counts.length || !(trend.max > 0)) return h('span', { 'aria-label': trend?.text || 'No run.' }, '-');
      const width = counts.length * 3, height = 18;
      return h('svg', { className: 'vm-trend', role: 'img', 'aria-label': trend.text, width, height, viewBox: `0 0 ${width} ${height}`, 'data-testid': 'trend' }, h('title', null, trend.text),
        h('line', { x1: 0, x2: width, y1: height - 0.5, y2: height - 0.5, stroke: 'currentColor', strokeOpacity: 0.25 }),
        counts.map((n, i) => { const tall = n > 0 ? Math.max(2, Math.round((n / trend.max) * (height - 1))) : 0; return tall ? h('rect', { key: i, x: i * 3, y: height - tall, width: 2, height: tall, fill: 'currentColor' }) : null; }));
    }
    // One week of a mission: its runs, those that ended verified, and the time they ran. `change` is set for this week only.
    const weekCell = (week, change) => (week?.runs ? `${week.runs} ${week.runs === 1 ? 'run' : 'runs'}${change ? ` (${change > 0 ? '+' : '-'}${Math.abs(change)})` : ''}, ${week.verified} verified${week.timeText ? `, ${week.timeText}` : ''}` : 'no run');
    // The last 8 weeks of one mission, the oldest on the left: runs, the share that ended verified and the median time.
    // Every value is written under its bar, and the sentence the server wrote says the same in words.
    function Weeks({ row }) {
      const trend = row.weeks, weeks = Array.isArray(trend?.weeks) ? trend.weeks.slice(0, 12) : [];
      if (!weeks.length) return null;
      const bar = (tall) => (tall > 0 ? h('i', { className: 'vm-wbar', 'aria-hidden': true, style: { height: `${tall}px` } }) : null), dash = h('span', { 'aria-label': 'not known' }, '-');
      return h('div', { 'data-weeks': row.id, style: { margin: '14px 0' } }, h('strong', null, row.title),
        !trend.total ? h('p', { className: 'vm-muted' }, trend.text) : h('div', { className: 'vm-scroll' }, h('table', { className: 'vm-table vm-weeks', 'aria-label': `${row.title}: the last ${weeks.length} weeks`, title: trend.text },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Week of'), weeks.map((w, i) => h('th', { key: w.from, scope: 'col' }, i === weeks.length - 1 ? `${w.label} (this week)` : w.label)))),
          h('tbody', null,
            h('tr', { 'data-line': 'runs' }, h('th', { scope: 'row' }, 'Runs'), weeks.map((w) => h('td', { key: w.from }, bar(w.runs > 0 ? Math.max(2, Math.round((w.runs / (trend.max || 1)) * 28)) : 0), String(w.runs)))),
            h('tr', { 'data-line': 'rate' }, h('th', { scope: 'row' }, 'Ended verified'), weeks.map((w) => h('td', { key: w.from }, w.rate === null ? dash : [bar(Math.round((w.rate / 100) * 28)), `${w.rate}%`]))),
            h('tr', { 'data-line': 'median' }, h('th', { scope: 'row' }, 'Median time'), weeks.map((w) => h('td', { key: w.from }, w.medianText || dash)))))));
    }
    function Numbers({ numbers, action, open: openMission }) {
      const [sort, setSort] = useState({ key: 'runs', descending: true }), [weeksOpen, setWeeksOpen] = useState(false);
      const rows = useMemo(() => sortRows(numbers?.rows ?? [], sort.key, sort.descending), [numbers?.key, sort.key, sort.descending]);
      if (!numbers?.rows?.length) return null;
      const dash = h('span', { 'aria-label': 'not recorded' }, '-');
      const by = (key) => setSort((s) => (s.key === key ? { key, descending: !s.descending } : { key, descending: key !== 'title' }));
      return h('details', { className: 'vm-card', 'data-testid': 'numbers' }, h('summary', null, `Numbers per mission, last ${numbers.days} days`),
        h('p', { className: 'vm-muted' }, 'Runs started in that time. The share is over the runs that ended (verified, failed or without passing evidence): a cancelled run and a run still going are left out. The time is the median of what the steps spent running, so waiting is not in it. Tokens are what the model reported. A dash means nothing was recorded.'),
        h('p', { className: 'vm-muted', 'data-testid': 'numbers-weeks' }, `This week against last week: the runs started (with the difference to last week), those that ended verified, and the time their steps spent running. A week starts on Monday, in your time zone (${numbers.timeZone || 'UTC'}).`),
        h('div', { className: 'vm-scroll' }, h('table', { className: 'vm-table', 'data-testid': 'numbers-table' },
          h('thead', null, h('tr', null, NUMBER_COLUMNS.map(([key, label]) => h('th', { key, scope: 'col', 'aria-sort': sort.key === key ? (sort.descending ? 'descending' : 'ascending') : 'none' }, h('button', { type: 'button', className: 'vm-sort', onClick: () => by(key), 'aria-label': `Sort by ${label.toLowerCase()}` }, `${label}${sort.key === key ? (sort.descending ? ' \u2193' : ' \u2191') : ''}`))), h('th', { scope: 'col' }, 'This week'), h('th', { scope: 'col' }, 'Last week'), h('th', { scope: 'col' }, 'Runs per day'))),
          h('tbody', null, rows.map((r) => h('tr', { key: r.id, 'data-row': r.id },
            h('td', null, h('a', { href: '#', onClick: (e) => { e.preventDefault(); openMission(r.id); } }, r.title)),
            h('td', null, r.runs),
            h('td', null, r.rate === null ? dash : `${r.rate}% (${r.verified} of ${r.ended})`),
            h('td', null, r.medianMs === null ? dash : r.medianText),
            h('td', null, r.tokens === null ? dash : `${r.tokens.toLocaleString('en-US')}${r.untracked ? ` (${r.untracked} ${r.untracked === 1 ? 'attempt' : 'attempts'} not reported)` : ''}`),
            h('td', { 'data-week': 'now', title: r.week?.text }, r.week ? weekCell(r.week.now, r.week.change) : dash),
            h('td', { 'data-week': 'before' }, r.week ? weekCell(r.week.before) : dash),
            h('td', null, h(Trend, { trend: r.trend }))))))),
        rows.some((r) => r.weeks) ? h('div', { 'data-testid': 'numbers-8-weeks' }, h('button', { type: 'button', 'aria-expanded': weeksOpen, onClick: () => setWeeksOpen(!weeksOpen) }, weeksOpen ? 'Hide the last 8 weeks' : 'Show the last 8 weeks, week by week')) : null,
        weeksOpen && rows.some((r) => r.weeks) ? h('div', { 'data-testid': 'numbers-8-weeks-rows' },
          h('p', { className: 'vm-muted' }, 'For each week: the runs started, the share of the ended runs that ended verified, and the median time their steps spent running. The same weeks as above (from Monday, in your time zone), the oldest on the left and this week so far on the right. A dash means nothing was recorded.'),
          rows.map((r) => (r.weeks ? h(Weeks, { key: r.id, row: r }) : null)),
          h('div', { className: 'vm-row' }, button('Download the 8 weeks as CSV', async () => { const result = await action({ action: 'numbers.weeksCsv', timeZone: numbers.timeZone || ZONE }); if (result?.csv) download(result.filename, result.csv, 'text/csv'); }))) : null,
        h('div', { className: 'vm-row' }, button('Download as CSV', async () => { const result = await action({ action: 'numbers.csv' }); if (result?.csv) download(result.filename, result.csv, 'text/csv'); })));
    }
    // The gallery of ready-made missions: picking one makes a draft, never a run.
    function Gallery({ cards, pick, close }) {
      return h('section', { className: 'vm-editor', 'data-testid': 'gallery' }, h('div', { className: 'vm-row vm-between' }, h('h2', null, 'Ready-made missions'), button('Close', close)),
        h('p', { className: 'vm-muted' }, 'Pick one to get a draft you can edit. Nothing is started for you: read the draft, fill in what it asks for, choose its workspace, then start it.'),
        h('div', { className: 'vm-grid' }, cards.map((c) => h('article', { className: 'vm-card', key: c.id, 'data-testid': `gallery-${c.id}` },
          h('div', { className: 'vm-row vm-between' }, h('h3', null, c.title), badge(c.group)), h('p', null, c.summary),
          h('p', { className: 'vm-muted' }, `${c.steps === 1 ? 'One step' : `${c.steps} steps`}${c.review ? ', the last one a review' : ''}${c.checks ? ` · ${c.checks === 1 ? 'one check' : `${c.checks} checks`}` : ''}${c.budget?.minutes ? ` · budget of ${c.budget.minutes} minutes` : ''}`),
          h('p', { className: 'vm-muted' }, `Before you start: ${c.fill}`),
          h('button', { type: 'button', 'aria-label': `Make a draft from "${c.title}"`, onClick: () => pick(c.id) }, 'Make a draft')))));
    }
    // The chain of a mission: off until the person chooses the mission to start after.
    function Chain({ mission: m, missions, action }) {
      const [afterId, setAfter] = useState(m.chain?.afterId ?? '');
      useEffect(() => { setAfter(m.chain?.afterId ?? ''); }, [m.chain?.afterId]);
      return h('details', { className: 'vm-card', 'data-testid': 'chain' }, h('summary', null, `Chain: ${m.chain ? m.chain.label : 'off'}`),
        h('p', { className: 'vm-muted' }, 'A chained mission starts by itself when a run of the mission you choose ends verified, while your harness runs. A mission made from an issue is verified later, when its pull request is merged, and any mission can be verified later with Verify outcomes: the chain starts then. It never starts after a run that failed, was cancelled, is uncertain, or ended without passing evidence. One verified run starts it once. If its own last run is not finished, it is not started. A chain that would loop is refused. The budget of the mission applies to each run.'),
        select('Start this mission after', afterId, setAfter, [['', 'No mission (chain off)'], ...missions.filter((x) => x.id !== m.id).map((x) => [x.id, x.title])]),
        h('div', { className: 'vm-row' }, button('Save chain', () => action({ action: 'mission.chain', id: m.id, revision: m.revision, afterId: afterId || null }))),
        m.chain?.last ? h('p', { className: 'vm-muted', 'data-testid': 'chain-last' }, `Last time, ${new Date(m.chain.last.at).toLocaleString()}: ${m.chain.last.note}`) : null,
        m.followers?.length ? h('p', { 'data-testid': 'followers' }, `When this mission ends verified, it starts: ${m.followers.map((f) => f.title).join(', ')}.`) : null);
    }
    // Two runs of the same mission side by side. Rows that differ are tinted and say so.
    function Compare({ runs, first, second, close, gone }) {
      const [a, setA] = useState(first), [b, setB] = useState(second), [result, setResult] = useState(null), [note, setNote] = useState('');
      useEffect(() => {
        let current = true; setResult(null); setNote('');
        if (!a || !b) return undefined;
        if (a === b) { setNote('Choose two different runs.'); return undefined; }
        request('/api/missions/act', { action: 'run.compare', a, b }).then((answer) => { if (current) setResult(answer); }).catch((e) => { if (current) setNote(e.message); /* One of the two was removed: the page reads again, and it leaves the list. */ if (e.gone) gone?.(); });
        return () => { current = false; };
      }, [a, b]);
      const options = [...runs].reverse().map((r) => [r.id, `${new Date(r.createdAt).toLocaleString()} · ${r.status}${r.archived ? ' · archived' : ''}`]);
      const c = result?.comparison, same = (differs) => h('td', null, differs ? 'differs' : 'same');
      const side = (s) => h('td', null, !s ? 'Not in this run' : [h('div', { key: 's' }, badge(s.status)), s.attempts ? h('div', { key: 'm' }, s.model) : h('div', { key: 'm', className: 'vm-muted' }, 'Not started'), s.attempts ? h('div', { key: 'u', className: 'vm-muted' }, `${s.attempts} ${s.attempts === 1 ? 'attempt' : 'attempts'}${s.time ? ` · ${s.time}` : ''}${s.tokensText ? ` · tokens: ${s.tokensText}` : ''}`) : null, s.error ? h('div', { key: 'e', className: 'vm-muted' }, s.error) : null]);
      const head = (label) => h('thead', null, h('tr', null, h('th', null, label), h('th', null, 'Run A'), h('th', null, 'Run B'), h('th', null, '')));
      const links = (title, urls) => (urls.length ? h('p', { key: title }, `${title}: `, urls.map((u, i) => [i ? ', ' : '', h('a', { key: u, href: u, target: '_blank', rel: 'noreferrer' }, u.replace('https://github.com/', ''))])) : null);
      return h('section', { className: 'vm-editor', 'data-testid': 'compare' }, h('div', { className: 'vm-row vm-between' }, h('h2', null, `Compare two runs${runs[0] ? ` of ${runs[0].name}` : ''}`), button('Close', close)),
        h('div', { className: 'vm-split' }, select('Run A', a, setA, options), select('Run B', b, setB, options)),
        note ? h('p', { className: 'vm-error', role: 'alert' }, note) : null, !c && !note ? h('p', { className: 'vm-muted' }, 'Comparing…') : null,
        c ? h('div', null,
          h('h3', null, 'What differs'), c.differences.length ? h('ul', { 'data-testid': 'differences' }, c.differences.map((d, i) => h('li', { key: i }, d))) : h('p', { 'data-testid': 'differences' }, 'Nothing differs between these two runs in status, models, attempts, checks or pull requests.'),
          h('h3', null, 'Side by side'), h('div', { className: 'vm-scroll' }, h('table', { className: 'vm-table', 'data-testid': 'compare-rows' }, head(''), h('tbody', null, c.rows.map((r) => h('tr', { key: r.key, 'data-differs': String(r.differs), 'data-row': r.key }, h('td', null, r.label), h('td', null, r.a), h('td', null, r.b), same(r.differs)))))),
          h('h3', null, 'Steps'), h('div', { className: 'vm-scroll' }, h('table', { className: 'vm-table', 'data-testid': 'compare-steps' }, head('Step'), h('tbody', null, c.steps.map((s) => h('tr', { key: s.id, 'data-differs': String(s.differs.length > 0), 'data-row': s.id }, h('td', null, s.title), side(s.a), side(s.b), h('td', null, s.differs.length ? `differs: ${s.differs.join(', ')}` : 'same')))))),
          h('h3', null, 'Checks'), c.checks.length ? h('div', { className: 'vm-scroll' }, h('table', { className: 'vm-table', 'data-testid': 'compare-checks' }, head('Check'), h('tbody', null, c.checks.map((k) => h('tr', { key: k.id, 'data-differs': String(k.differs) }, h('td', null, k.label), h('td', null, k.a ?? 'not there'), h('td', null, k.b ?? 'not there'), same(k.differs)))))) : h('p', { className: 'vm-muted' }, 'Neither run has a check.'),
          h('h3', null, 'Pull requests'), c.pullRequests.a.length || c.pullRequests.b.length ? h('div', null, links('In both runs', c.pullRequests.both), links('Only in run A', c.pullRequests.onlyA), links('Only in run B', c.pullRequests.onlyB)) : h('p', { className: 'vm-muted' }, 'Neither run is about a pull request.'),
          h('div', { className: 'vm-row' }, button('Download as Markdown', () => download(result.filename, result.markdown, 'text/markdown')))) : null);
    }
    // A mission from a GitHub issue: the issue's text is the objective and
    // its checklist the acceptance checks.
    function IssueForm({ workspaces, save, close }) {
      const [issue, setIssue] = useState(''), [workspaceId, setWorkspace] = useState('');
      return h('form', { className: 'vm-editor', onSubmit: (e) => { e.preventDefault(); save({ issue, ...(workspaceId ? { workspaceId } : {}) }); } }, h('h2', null, 'Mission from a GitHub issue'),
        h('p', { className: 'vm-muted' }, 'The issue becomes the objective. Each item of its checklist becomes a check that passes when it is ticked in the issue, and the mission is verified when the issue is closed by a merged pull request with green checks.'),
        field('Issue', issue, setIssue, { required: true, placeholder: 'owner/repository#12, or the address of the issue' }),
        select('Workspace', workspaceId, setWorkspace, [['', 'Default workspace'], ...workspaces.map((w) => [w.id, w.title ?? w.path])]),
        h('div', { className: 'vm-row' }, h('button', { type: 'submit' }, 'Create mission'), button('Cancel', close)));
    }
    // The issue watch: off until the person turns it on, for the repositories they name.
    function IssueWatch({ watch, action }) {
      const [enabled, setEnabled] = useState(watch.enabled), [repos, setRepos] = useState(watch.repos.join('\n')), [note, setNote] = useState('');
      useEffect(() => { setEnabled(watch.enabled); setRepos(watch.repos.join('\n')); }, [watch.enabled, watch.repos.join(' ')]);
      const save = async () => { const result = await action({ action: 'issues.settings', enabled, repos }); if (result) setNote(result.issueWatch.enabled ? 'Saved. The first check runs within a few minutes, or now with "Check now".' : 'Saved. The watch is off.'); };
      const check = async () => { const result = await action({ action: 'issues.check' }); if (result) setNote(result.created ? `${result.created} ${result.created === 1 ? 'draft was' : 'drafts were'} made.` : 'Nothing new.'); };
      return h('details', { className: 'vm-card', 'data-testid': 'issue-watch' }, h('summary', null, `Drafts from GitHub issues: ${watch.enabled ? `on, ${watch.repos.length} ${watch.repos.length === 1 ? 'repository' : 'repositories'}` : 'off'}`),
        h('p', { className: 'vm-muted' }, `Every ${watch.everyMinutes} minutes while your harness runs, each open issue labelled "${watch.label}" in these repositories becomes one mission draft, with the text of the issue quoted in the brief and a link back. A draft is never started for you, and nothing is written to GitHub.`),
        h('label', { className: 'vm-check' }, h('input', { type: 'checkbox', checked: enabled, onChange: (e) => setEnabled(e.target.checked) }), h('span', null, 'Make mission drafts from labelled issues')),
        field('Repositories, one per line (owner/name)', repos, setRepos, { multiline: true, placeholder: 'owner/name' }),
        h('div', { className: 'vm-row' }, button('Save', save), watch.enabled ? button('Check now', check) : null, note ? h('span', { className: 'vm-muted', role: 'status' }, note) : null),
        watch.lastAt ? h('p', { className: 'vm-muted' }, `Last check ${new Date(watch.lastAt).toLocaleString()}. ${watch.handled} ${watch.handled === 1 ? 'issue' : 'issues'} handled so far.`) : null,
        (watch.results ?? []).filter((row) => !row.ok || row.note || row.created).map((row) => h('p', { key: row.repo, className: row.ok ? 'vm-muted' : 'vm-error' }, `${row.repo}: ${row.ok ? `${row.created} new` : 'could not be read'}${row.note ? `. ${row.note}` : ''}`)));
    }
    function WorkflowEditor({ initial, workspaces, models, save, close, action }) {
      const last = initial?.versions?.at(-1), [name, setName] = useState(initial?.name ?? ''), [steps, setSteps] = useState(last?.steps ?? [{ id: 'step-1', title: 'Step 1', prompt: '', dependsOn: [], checks: [] }]), [inputs, setInputs] = useState(last?.inputs ?? []), [source, setSource] = useState('');
      return h('form', { className: 'vm-editor', onSubmit: (e) => { e.preventDefault(); save({ name, steps, inputs, ...(source ? { sessionId: source } : {}) }); } },
        h('h2', null, initial ? `New version of ${initial.name}` : 'Reusable workflow'), field('Name', name, setName, { required: true }),
        !initial ? h('div', null, field('Source session (optional)', source, setSource, { list: 'vx-sessions', placeholder: 'Pick a recent session, or paste its id' }), button('Load session steps', async () => { const answer = await action({ action: 'workflow.draftFromSession', sessionId: source }); if (answer?.draft) { setSteps(answer.draft.steps); setInputs(answer.draft.inputs); if (!name) setName(answer.draft.name); } }, !source)) : null,
        !initial ? h('div', { className: 'vm-row' }, button('Start from a crew: plan, build, review', async () => { const answer = await action({ action: 'workflow.crewDraft' }); if (answer?.draft) { setSteps(answer.draft.steps); setInputs(answer.draft.inputs); if (!name) setName(answer.draft.name); } }), h('span', { className: 'vm-muted' }, 'Three steps, the plan and the review on another model than the build when one is offered.')) : null,
        source ? h('p', { className: 'vm-muted' }, 'The source must have a completed successful turn. These reviewed steps and inputs will be saved with its provenance.') : null,
        h('details', { open: inputs.length > 0 }, h('summary', null, 'Variable inputs'), inputs.map((f, i) => h('div', { key: i, className: 'vm-split' }, field('Input name', f.name, (name) => setInputs(inputs.map((x, n) => n === i ? { ...x, name, label: name } : x))), select('Type', f.type, (type) => setInputs(inputs.map((x, n) => n === i ? { ...x, type } : x)), [['string', 'Text'], ['number', 'Number'], ['boolean', 'Boolean']]))), button('Add input', () => setInputs([...inputs, { name: '', label: '', type: 'string', required: true }]))),
        h(Steps, { value: steps, onChange: setSteps, workspaces, models }),
        h('div', { className: 'vm-row' }, h('button', { type: 'submit' }, 'Save workflow version'), button('Cancel', close)));
    }
    function MissionDetail({ mission: m, missions, runs, compare, action, openSession, edit, close }) {
      const [change, setChange] = useState({ repo: '', number: '', head: '', dependsOn: '' }), [message, setMessage] = useState(''), [source, setSource] = useState(''), [desired, setDesired] = useState('{}'), [observed, setObserved] = useState('{}'), [session, setSession] = useState('');
      const act = (name, more = {}) => action({ action: name, id: m.id, revision: m.revision, ...more });
      return h('section', { className: 'vm-editor' }, h('div', { className: 'vm-row vm-between' }, h('h2', null, m.title), badge(m.status), button('Close', close)), m.source?.kind === 'github_issue_watch' ? h('p', { className: 'vm-muted' }, 'Draft from ', h('a', { href: m.source.url, target: '_blank', rel: 'noreferrer' }, `${m.source.repo}#${m.source.number}`), m.status === 'draft' ? '. Read it, then edit it or start it: nothing runs until you do.' : '.') : null, m.source?.kind === 'file' && m.status === 'draft' ? h('p', { className: 'vm-muted' }, 'Draft from a mission file. Read it, choose its workspace with Edit, then start it: nothing runs until you do.') : null, m.source?.kind === 'gallery' && m.status === 'draft' ? h('p', { className: 'vm-muted', 'data-testid': 'gallery-note' }, `Draft from a ready-made mission. ${m.source.fill ?? ''} Use Edit for that and to choose its workspace, then start it: nothing runs until you do.`) : null, m.source?.kind === 'github_issue' ? h('p', { className: 'vm-muted' }, 'From ', h('a', { href: m.source.url, target: '_blank', rel: 'noreferrer' }, `${m.source.repo}#${m.source.number}`), m.status === 'unverified' ? '. Its checks are read again every ten minutes until the pull request is merged.' : '.') : null, h('p', { style: { whiteSpace: 'pre-wrap' } }, m.objective), h(Budget, { use: m.budgetUse }), m.retryOnSecond ? h('p', { className: 'vm-muted' }, 'A step that fails, or work the reviewer rejects, is done again once on the cloud model.') : null,
        h('div', { className: 'vm-row' }, button('Start mission', () => act('mission.start')), button('Run tonight', () => act('mission.start', { tonight: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })), button('Verify outcomes', () => act('mission.verify', session ? { sessionId: session } : {})), button('Edit', edit), button('Export as a file', async () => { const result = await action({ action: 'mission.export', id: m.id }); if (result?.package) download(result.filename, `${JSON.stringify(result.package, null, 2)}\n`, 'application/json'); })),
        h('p', { className: 'vm-muted' }, 'The file holds the definition only: title, objective, steps with their roles and models and whether they wait for you, checks, budget and retry. No run, session, folder or schedule is in it.'),
        runs.filter(waitStepOf).map((run) => h(WaitNote, { key: run.id, run, action })),
        h(Schedule, { mission: m, action }),
        h(Chain, { mission: m, missions, action }),
        runs.length > 1 ? h('p', null, button('Compare its last two runs', () => compare(runs.at(-2).id, runs.at(-1).id)), ' ', h('span', { className: 'vm-muted' }, `${runs.length} runs. Status, time, tokens, model of each step, checks and pull requests, side by side.`)) : null,
        h(Receipt, { receipt: m.receipt }),
        h('h3', null, 'Sessions'), (m.sessionIds ?? []).map((id) => h('p', { key: id }, button(`Open ${id.slice(0, 12)}`, () => openSession(id)))),
        field('Session to attach or verify', session, setSession), button('Attach session', () => act('mission.attach', { sessionId: session }), !session),
        h('details', null, h('summary', null, `Coordinated pull requests (${m.changes.length})`),
          m.changes.map((c, i) => h('div', { className: 'vm-card', key: c.id }, h('strong', null, `${i + 1}. ${c.repo}#${c.number}`), ' ', badge(c.status), c.ready !== undefined ? badge(c.ready ? 'Ready in release order' : 'Waiting for checks or dependencies') : null, h('p', { className: 'vm-muted' }, `${c.id} · depends on ${c.dependsOn.join(', ') || 'nothing'}`), h('small', null, `Expected commit ${c.head}`), c.evidence ? h('pre', null, JSON.stringify(c.evidence, null, 2)) : null, h('div', { className: 'vm-row' }, button('Edit change', () => setChange({ ...c, dependsOn: c.dependsOn.join(', ') })), button('Remove change', () => act('changes.remove', { changeId: c.id }))))),
          field('Change ID (leave blank for new)', change.id ?? '', (id) => setChange({ ...change, id })), field('Repository owner/name', change.repo, (repo) => setChange({ ...change, repo })), field('PR number', change.number, (number) => setChange({ ...change, number }), { type: 'number' }), field('Expected full commit SHA', change.head, (head) => setChange({ ...change, head })), field('Depends on change IDs, comma separated', change.dependsOn, (dependsOn) => setChange({ ...change, dependsOn })),
          h('div', { className: 'vm-row' }, button('Add pull request', () => act('changes.add', { change: { ...change, number: Number(change.number), dependsOn: change.dependsOn.split(',').map((s) => s.trim()).filter(Boolean) } })), button('Refresh PR evidence', () => act('changes.refresh')))),
        m.kind === 'incident' ? h('div', null, h('h3', null, 'Incident evidence'), field('Event or observation', message, setMessage, { multiline: true }), field('Source link or reference', source, setSource), button('Record event', () => act('incident.event', { message, source }), !message || !source)) : null,
        m.kind === 'drift' ? h('div', null, h('h3', null, 'Compare infrastructure snapshots'), field('Snapshot source', source, setSource), h('div', { className: 'vm-split' }, field('Desired state (JSON)', desired, setDesired, { multiline: true }), field('Observed state (JSON)', observed, setObserved, { multiline: true })), button('Compare and propose', () => { try { return act('drift.compare', { source, desired: JSON.parse(desired), observed: JSON.parse(observed) }); } catch (e) { return action({ _error: `Invalid snapshot JSON: ${e.message}` }); } }), m.drift ? h('div', null, h('p', null, `${m.drift.changes.length} differences. Changes remain proposals.`), h('pre', null, JSON.stringify(m.drift.proposal, null, 2))) : null) : null,
        h('details', null, h('summary', null, 'Evidence timeline'), [...m.timeline].reverse().map((e) => h('div', { key: e.id, className: 'vm-note' }, h('small', null, new Date(e.at).toLocaleString()), h('p', null, e.message), e.evidence ? h('pre', null, JSON.stringify(e.evidence, null, 2)) : null))));
    }
    // Shares the latest version of a workflow in a room: what leaves is named first.
    function WorkflowShare({ workflow, action, close }) {
      const [rooms, setRooms] = useState(null), [room, setRoom] = useState(''), [note, setNote] = useState('');
      useEffect(() => { request('/api/rooms/state').then((d) => { setRooms(d.rooms ?? []); setRoom(d.rooms?.[0]?.id ?? ''); }).catch((e) => setNote(e.message)); }, []);
      const share = async () => {
        const target = rooms.find((r) => r.id === room); if (!target) return;
        const exported = await action({ action: 'workflow.export', id: workflow.id }); if (!exported?.package) return;
        try { await request('/api/rooms/act', { id: target.id, revision: target.revision, action: 'share', kind: 'workflow', title: workflow.name, body: JSON.stringify(exported.package), sources: [], confirmShare: true }); setNote(`Shared in ${target.title}.`); setRooms(null); }
        catch (e) { setNote(e.message); }
      };
      return h('section', { className: 'vm-editor' }, h('h2', null, `Share ${workflow.name}`),
        h('p', { className: 'vm-muted' }, `The people of the room get version ${workflow.versions.length}: its name, its inputs and the instructions and checks of its ${workflow.versions.at(-1).steps.length === 1 ? 'step' : `${workflow.versions.at(-1).steps.length} steps`}. Your folders, environments, capability profiles and runs stay with you.`),
        note ? h('p', { role: 'status' }, note) : null,
        rooms && !rooms.length ? h('p', null, 'You are in no room yet. Create one in Today, Rooms.') : null,
        rooms?.length ? select('Room', room, setRoom, rooms.map((r) => [r.id, r.title])) : null,
        h('div', { className: 'vm-row' }, rooms?.length ? button('Share this workflow', share) : null, button('Close', close)));
    }
    function WorkflowRunner({ workflow, action, close }) {
      const [version, setVersion] = useState(workflow.versions.at(-1).number), [values, setValues] = useState({}), [preview, setPreview] = useState(null);
      const definition = workflow.versions.find((v) => v.number === version);
      const run = async (dryRun, tonight = false) => { const result = await action({ action: dryRun ? 'workflow.dryRun' : 'workflow.run', id: workflow.id, version, inputs: values, ...(tonight ? { tonight: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } : {}) }); if (result?.dryRun) setPreview(result); else if (result?.run) close(); };
      return h('section', { className: 'vm-editor' }, h('h2', null, workflow.name), select('Version', version, (v) => { setVersion(Number(v)); setValues({}); setPreview(null); }, workflow.versions.map((v) => [v.number, `Version ${v.number}`])),
        definition.inputs.map((f) => f.type === 'boolean' ? select(f.label, values[f.name] === undefined ? '' : String(values[f.name]), (v) => setValues({ ...values, [f.name]: v === 'true' }), [['', 'Choose'], ['true', 'Yes'], ['false', 'No']]) : field(f.label, values[f.name] ?? '', (v) => setValues({ ...values, [f.name]: f.type === 'number' ? Number(v) : v }), { type: f.type === 'number' ? 'number' : 'text' })),
        h('div', { className: 'vm-row' }, button('Preview run', () => run(true)), button('Run workflow', () => run(false)), button('Run tonight', () => run(false, true)), button('Close', close)), preview ? h('div', null, h('p', { className: 'vm-muted' }, preview.effects), preview.steps.map((s) => h('div', { className: 'vm-card', key: s.id }, h('strong', null, s.title), s.waitForGo ? h('p', { className: 'vm-muted' }, 'Waits for you before it starts.') : null, h('pre', null, s.prompt)))) : null);
    }
    // The step a run waits for a person on, or null.
    const waitStepOf = (run) => (run?.status === 'waiting' && run.wait?.stepId ? (run.steps ?? []).find((s) => s.id === run.wait.stepId) ?? null : null);
    // How long a wait has left before its limit, and what happens then. The inbox says the same (gate/waits.mjs `leftText`).
    function waitLeftText(untilMs, nowMs, answer) {
      const then = answer === 'go' ? 'the step starts by itself' : 'the run stops';
      if (typeof untilMs !== 'number' || !isFinite(untilMs)) return 'No limit: it waits until you answer.';
      const s = Math.ceil((untilMs - nowMs) / 1000);
      if (!(s > 0)) return `The limit has passed: ${then}.`;
      const m = Math.ceil(s / 60), hours = Math.ceil(m / 60), d = Math.floor(hours / 24);
      const span = s < 60 ? `${s} s` : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${d} ${d === 1 ? 'day' : 'days'}${hours % 24 ? ` ${hours % 24} h` : ''}`;
      return `${span} left, then ${then}.`;
    }
    // The clock of this device against the one of the harness (`now` of each reading): only a device wrong by more than half a minute is corrected.
    const harnessClock = { skew: 0 };
    // The time left of a wait, written again every second while it has a limit.
    function WaitLeft({ wait }) {
      const [, tick] = useState(0), until = Date.parse(wait?.until ?? '');
      useEffect(() => { if (!isFinite(until)) return undefined; const timer = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(timer); }, [until]);
      return h('p', { 'data-testid': 'wait-left' }, h('strong', null, waitLeftText(isFinite(until) ? until : null, Date.now() - harnessClock.skew, wait?.defaultAnswer)));
    }
    // A run that waits for a person: what the step is about to do, and Go or Stop.
    // How long before its limit a wait is told again ("A mission wait ends soon"), in ms, or null when it has no such notice: no limit, or a
    // wait shorter than 5 minutes. The rule of gate/wait-soon.mjs (`earlyMs`, `soonAt`): the minutes the step asked when they are less than the
    // wait is long, or else 10 minutes, or a fifth of a wait under 50 minutes. A wait given an hour more is counted from the moment it was asked.
    function waitEarlyMs(wait) {
      const until = Date.parse(wait?.until ?? ''), asked = Date.parse(wait?.askedAt ?? ''), more = Date.parse(wait?.more?.at ?? '');
      const length = until - (isFinite(more) && isFinite(asked) && more > asked ? more : asked), early = wait?.earlyMinutes;
      if (!(length >= 300000)) return null;
      return Number.isInteger(early) && early >= 1 && early * 60000 < length ? early * 60000 : length < 3000000 ? length / 5 : 600000;
    }
    // "You will be told again 45 minutes before the end.", while that notice is still to come; nothing once it is due, or for a wait that has none.
    function waitEarlyText(wait, nowMs) {
      const early = waitEarlyMs(wait); if (early === null || !(nowMs < Date.parse(wait.until) - early)) return '';
      const m = Math.max(1, Math.round(early / 60000)), hours = Math.floor(m / 60), exact = m * 60000 === early;
      const span = m < 60 ? `${m} ${m === 1 ? 'minute' : 'minutes'}` : `${hours} ${hours === 1 ? 'hour' : 'hours'}${m % 60 ? ` ${m % 60} min` : ''}`;
      return `You will be told again ${exact ? '' : 'about '}${span} before the end.`;
    }
    // "14:05" in the time of this device, with the day when it is not today: the moment a limit was moved.
    function movedWhen(at, nowMs) {
      const d = new Date(at), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return d.toDateString() === new Date(nowMs).toDateString() ? time : `${time} on ${d.toLocaleDateString()}`;
    }
    // "Moved by one hour at 14:05: the limit is now 15:35.", for whoever reads a run that another person gave an hour more.
    function waitMovedText(wait, nowMs) {
      const at = Date.parse(wait?.more?.at ?? ''), until = Date.parse(wait?.until ?? '');
      return isFinite(at) ? `Moved by one hour at ${movedWhen(at, nowMs)}${isFinite(until) ? `: the limit ${nowMs >= until ? 'was' : 'is now'} ${movedWhen(until, nowMs)}` : ''}.` : '';
    }
    function WaitNote({ run, action }) {
      // Read again every second while the wait has a limit: An hour more goes once the limit has passed, and the line of the early notice once it is due.
      const [, tick] = useState(0), until = Date.parse(run.wait?.until ?? '');
      useEffect(() => { if (!isFinite(until)) return undefined; const timer = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(timer); }, [until]);
      const step = waitStepOf(run); if (!step) return null;
      const nowMs = Date.now() - harnessClock.skew, passed = isFinite(until) && nowMs >= until, early = run.quiet ? '' : waitEarlyText(run.wait, nowMs), moved = waitMovedText(run.wait, nowMs);
      const about = String(step.prompt ?? ''), model = step.retryModel ?? step.model;
      return h('div', { className: 'vm-note', 'data-testid': 'wait', role: 'group', 'aria-label': `Waiting for you: ${run.name}` },
        h('p', null, h('strong', null, `Waiting for you before the step "${step.title}".`), ' It is about to do this:'),
        h('pre', null, about.length > 1200 ? `${about.slice(0, 1200)}…` : about),
        h('p', { className: 'vm-muted' }, `${step.role ? `Role: ${step.role}. ` : ''}Model: ${model ? model.name ?? model.model : 'default model'}. Asked ${new Date(run.wait.askedAt).toLocaleString()}. ${run.wait.until ? (run.wait.defaultAnswer === 'go' ? `Without an answer by ${new Date(run.wait.until).toLocaleString()}, the step starts by itself (Go by default). ` : `Without an answer by ${new Date(run.wait.until).toLocaleString()}, the wait ends as not approved and the run stops. `) : ''}Waiting does not count against the time budget.`),
        h(WaitLeft, { wait: run.wait }),
        moved ? h('p', { className: 'vm-muted', 'data-testid': 'wait-moved' }, moved) : null,
        early ? h('p', { className: 'vm-muted', 'data-testid': 'wait-early' }, early) : null,
        // A quiet run is told to nobody (workbench/index.js leaves it out of the feed): no notice comes, at its start or before its end.
        run.quiet ? h('p', { className: 'vm-muted', 'data-testid': 'wait-quiet' }, 'This run is quiet: nobody is told that it waits. It is answered here only.') : null,
        h('div', { className: 'vm-row' }, button('Go', async () => { const result = await action({ action: 'run.go', id: run.id, revision: run.revision }); /* Go was said and the run did not go on: the page says why. */ if (result?.after && result.after.state !== 'started') action({ _error: result.after.text }); }), button('Stop', () => action({ action: 'run.stop', id: run.id, revision: run.revision })), run.wait.until && !run.wait.more && !passed ? button('An hour more', () => action({ action: 'run.more', id: run.id, revision: run.revision })) : null, h('span', { className: 'vm-muted' }, `Go starts the step. Stop ends the run, and the step is not started.${run.wait.until ? (run.wait.more ? ' This wait was given an hour more: that can be asked once.' : passed ? '' : ' An hour more moves the limit by one hour, once per wait.') : ''}`)));
    }
    const AFTER_GO = { paused: ' The run is paused on its budget, and the step was not started.', cancelled: ' The run was cancelled, and the step was not started.', trouble: ' The step ran into a problem.' };
    const goAnswerText = (go) => (go?.answer === 'go' && go.by === 'default' ? `Nobody answered within ${go.limitMinutes} ${go.limitMinutes === 1 ? 'minute' : 'minutes'}: Go by default, ${new Date(go.at).toLocaleString()}.${AFTER_GO[go.after] ?? ''}` : go?.answer === 'go' ? `You said Go, ${new Date(go.at).toLocaleString()}.${AFTER_GO[go.after] ?? ''}` : go?.answer === 'stop' ? `Not approved: you said Stop, ${new Date(go.at).toLocaleString()}.` : go?.answer === 'expired' ? `Not approved: no answer within ${go.limitMinutes} ${go.limitMinutes === 1 ? 'minute' : 'minutes'}.` : '');
    // The limit of the wait was moved before it was answered: the step still says so, and when.
    const goText = (go) => { const text = goAnswerText(go), at = Date.parse(go?.movedAt ?? ''); return text && isFinite(at) ? `${text} The limit had been moved by one hour at ${movedWhen(at, Date.now() - harnessClock.skew)}.` : text; };
    function RunCard({ run, previous, compare, action, openSession }) {
      const [stepId, setStep] = useState(''), [resolution, setResolution] = useState('completed'), [note, setNote] = useState(''), [more, setMore] = useState({ minutes: '', tokens: '' });
      const onBudget = run.status === 'paused' && run.pause?.kind === 'budget', waitStep = waitStepOf(run);
      const unresolved = run.steps.filter((s) => ['failed', 'uncertain', 'running'].includes(s.status) || (s.status === 'unverified' && (s.checks.length || s.role === 'reviewer')));
      return h('article', { className: 'vm-card' }, h('div', { className: 'vm-row vm-between' }, h('h3', null, run.name), /* A quiet run that waits is told to nobody: the list marks it, so that somebody sees it needs an answer here. */ run.quiet && waitStep ? h('span', { className: 'vm-row' }, badge('Waiting for you'), h('span', { className: 'vm-badge', 'data-testid': 'run-quiet-waits' }, 'Quiet: answer here')) : badge(run.status === 'tonight' ? 'waits for the night' : onBudget ? 'paused on budget' : waitStep ? 'Waiting for you' : run.status)), h('p', { className: 'vm-muted' }, `Version ${run.version} · ${new Date(run.createdAt).toLocaleString()}${run.trigger === 'recurring' ? ' · started by its schedule' : ''}${run.trigger === 'chain' ? ` · started by a chain, after "${run.chainedFrom?.title || 'another mission'}" ${run.chainedFrom?.late ? 'was verified after its run ended' : 'ended verified'}` : ''}`), run.error ? h('p', { className: 'vm-error' }, run.error) : null,
        run.status === 'unverified' && run.verifiedLater ? h('p', { className: 'vm-muted', 'data-testid': 'verified-later' }, `Verified later, ${new Date(run.verifiedLater.at).toLocaleString()}: ${run.verifiedLater.why === 'issue' ? 'its pull request was merged' : 'its checks passed when run again'} after the run ended.`) : null,
        h(WaitNote, { run, action }),
        h(Budget, { use: run.budgetUse }), run.budgetUse?.warning && !onBudget ? h('p', { className: 'vm-muted' }, `${run.budgetUse.warning.message} (${new Date(run.budgetUse.warning.at).toLocaleString()})`) : null,
        onBudget ? h('div', { className: 'vm-note' }, h('div', { className: 'vm-split' }, run.budget?.minutes ? field('Minutes to add', more.minutes, (minutes) => setMore({ ...more, minutes }), { type: 'number', min: 1, step: 1 }) : null, run.budget?.tokens ? field('Tokens to add', more.tokens, (tokens) => setMore({ ...more, tokens }), { type: 'number', min: 1, step: 1 }) : null),
          button('Add budget and continue', () => action({ action: 'run.addBudget', id: run.id, revision: run.revision, ...(more.minutes ? { minutes: Number(more.minutes) } : {}), ...(more.tokens ? { tokens: Number(more.tokens) } : {}) }), !more.minutes && !more.tokens)) : null,
        run.steps.map((s) => h('div', { key: s.id, className: 'vm-note' }, h('div', { className: 'vm-row' }, h('strong', null, s.title), badge(s.status), s.role ? badge(s.role) : null, s.retryModel || s.model ? h('span', { className: 'vm-muted' }, (s.retryModel ?? s.model).name ?? (s.retryModel ?? s.model).model) : null, s.sessionId ? button('Open session', () => openSession(s.sessionId)) : null), s.waitForGo ? h('p', { className: 'vm-muted' }, goText(s.go) || 'Waits for you before it starts.') : null, s.modelNote ? h('p', { className: 'vm-muted' }, s.modelNote) : null, h(Attempts, { step: s }), h(Receipt, { receipt: s.receipt }), (s.sessionIds ?? []).filter((id) => id !== s.sessionId).map((id) => h('p', { key: id }, button('Open earlier attempt', () => openSession(id)))))),
        h(Receipt, { receipt: run.receipt }),
        h('div', { className: 'vm-row' }, ['verified', 'unverified', 'failed', 'cancelled'].includes(run.status) ? button('Download report', async () => { const result = await action({ action: 'run.report', id: run.id }); if (result?.markdown) download(result.filename, result.markdown, 'text/markdown'); }) : null, previous ? button('Compare with the run before', () => compare(previous.id, run.id)) : null, run.status === 'tonight' ? button('Start now', () => action({ action: 'run.startNow', id: run.id, revision: run.revision })) : null, ['waiting', 'interrupted'].includes(run.status) && !waitStep ? button('Continue remaining steps', () => action({ action: 'run.continue', id: run.id, revision: run.revision })) : null, ['tonight', 'queued', 'running', 'uncertain', 'waiting', 'interrupted', 'paused'].includes(run.status) && !waitStep ? button('Cancel run', () => action({ action: 'run.cancel', id: run.id, revision: run.revision })) : null),
        unresolved.length && !['queued', 'running'].includes(run.status) ? h('details', null, h('summary', null, 'Reconcile interrupted or failed work'), h('p', { className: 'vm-muted' }, 'Inspect the linked session and external state first. Repeating a step can repeat its effects.'), select('Step', stepId || unresolved[0].id, setStep, unresolved.map((s) => [s.id, s.title])), select('Observed outcome', resolution, setResolution, [['completed', 'Work completed: recheck evidence'], ['not_executed', 'Confirmed not executed: allow another attempt'], ['abandon', 'Abandon this run']]), field('Evidence or explanation', note, setNote, { multiline: true }), button('Record resolution', () => action({ action: 'run.resolve', id: run.id, revision: run.revision, stepId: stepId || unresolved[0].id, resolution, note }), !note.trim())) : null);
    }
    // The night queue: runs held until the night window opens and nobody waits
    // for the model, one at a time, and what they came to the morning after.
    function Night({ data, action }) {
      const night = data.night ?? {}, summary = (data.attention ?? []).find((item) => item.kind === 'night');
      const [open, setOpen] = useState(false), [window_, setWindow] = useState(night.window ?? '22:00-07:00'), [zone, setZone] = useState(night.timeZone ?? 'UTC');
      useEffect(() => { setWindow(night.window ?? '22:00-07:00'); setZone(night.timeZone ?? 'UTC'); }, [night.window, night.timeZone]);
      if (!night.waiting && !summary && !open) return h('p', { className: 'vm-muted' }, `Night queue: ${night.window} (${night.timeZone}). "Run tonight" holds a mission or a workflow until then. `, button('Change', () => setOpen(true)));
      return h('section', { className: 'vm-card' }, h('div', { className: 'vm-row vm-between' }, h('h3', null, 'Night queue'), badge(night.open ? 'window open' : `opens ${String(night.window).slice(0, 5)}`)),
        h('p', { className: 'vm-muted' }, `${night.waiting || 'No'} ${night.waiting === 1 ? 'run waits' : 'runs wait'} for ${night.window} (${night.timeZone}). They start one at a time when nobody waits for the model; a chat always goes first.`),
        summary ? h('div', { className: 'vm-note' }, h('strong', null, summary.title), h('p', null, summary.message), button('Mark read', () => action({ action: 'night.read' }))) : null,
        open ? h('div', { className: 'vm-split' }, field('Window (from-to, 24 h)', window_, setWindow, { placeholder: '22:00-07:00' }), field('Time zone', zone, setZone, { placeholder: 'Europe/Paris' })) : null,
        h('div', { className: 'vm-row' }, open ? button('Save', async () => { if (await action({ action: 'night.settings', window: window_, timeZone: zone })) setOpen(false); }) : button('Change the window', () => setOpen(true)), open ? button('Use my time zone', () => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone)) : null));
    }
    function Page({ openSession }) {
      const [data, setData] = useState(null), [error, setError] = useState(''), [readError, setReadError] = useState(''), [busy, setBusy] = useState(false), [tab, setTab] = useState('missions'), [editing, setEditing] = useState(null), [selected, setSelected] = useState(null), [runner, setRunner] = useState(null), [sharing, setSharing] = useState(null), [comparing, setComparing] = useState(null);
      // A reading that failed says so until the next one works. What a refused action said is kept apart:
      // it stays until the next action, whatever the readings do meanwhile.
      // Each reading says the time of the harness: a wait counts its time left against it.
      const readState = async () => { const got = await request('/api/missions/state'), by = Date.now() - Date.parse(got?.now ?? ''); harnessClock.skew = isFinite(by) && Math.abs(by) > 30000 ? by : 0; return got; };
      const reload = useCallback(async () => { try { setData(await readState()); setReadError(''); } catch (e) { setReadError(e.message); } }, []);
      useEffect(() => { reload(); const id = setInterval(() => { if (!document.hidden) reload(); }, 5000); return () => clearInterval(id); }, [reload]);
      const pending = useRef(false);
      const action = async (body) => { if (body._error) { setError(body._error); return; } if (pending.current) return; pending.current = true; setBusy(true); setError(''); try { const result = await request('/api/missions/act', body); await reload(); return result; } catch (e) { /* A run that was removed says so (see `request`). */ setError(e.message); /* A refused action may have changed things (a wait that ended): the page shows them now, and keeps what the action said. */ try { setData(await readState()); } catch { /* the next reading says it */ } } finally { pending.current = false; setBusy(false); } };
      // A mission file is read here and checked by the server like a form.
      const fileInput = useRef(null);
      const importFile = async (file) => {
        if (!file) return;
        if (file.size > 1_000_000) { setError('This mission file is too large.'); return; }
        let parsed; try { parsed = JSON.parse(await file.text()); } catch { setError('This file is not JSON, so it is not a mission file.'); return; }
        const result = await action({ action: 'mission.import', package: parsed }); if (result?.mission) { setEditing(null); setSelected(result.mission.id); }
      };
      const workspaceOptions = data?.options?.workspaces ?? [], modelOptions = data?.options?.models ?? [], mission = data?.missions.find((m) => m.id === selected);
      // Every run, the archived ones too, oldest first: what two runs of one mission are chosen from.
      const allRuns = [...(data?.runs ?? []), ...(data?.archivedRuns ?? []).map((r) => ({ ...r, archived: true }))].sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)));
      const compare = (a, b) => setComparing({ a, b, workflowId: allRuns.find((r) => r.id === a)?.workflowId });
      return h('div', { className: 'vm-page', 'data-testid': 'missions' }, h('style', null, CSS), h('div', { className: 'vm-wrap' },
        h('div', { className: 'vm-row vm-between' }, h('div', null, h('h1', null, 'Missions'), h('p', { className: 'vm-muted' }, 'Work across sessions, verify outcomes, and repeat successful procedures.')), button('Refresh', reload, busy)),
        h('div', { className: 'vm-row' }, ['missions', 'workflows', 'runs'].map((value) => h('button', { key: value, type: 'button', 'aria-pressed': tab === value, onClick: () => { setTab(value); setEditing(null); setSelected(null); setRunner(null); setSharing(null); setComparing(null); } }, value === 'runs' ? 'Runs & recovery' : value[0].toUpperCase() + value.slice(1)))),
        (error || readError) ? h('p', { className: 'vm-error', role: 'alert' }, error || readError) : null, !data ? h('p', null, 'Loading missions…') : null,
        editing?.type === 'mission' ? h(MissionEditor, { key: editing.initial?.id ?? 'new', initial: editing.initial, workspaces: workspaceOptions, models: modelOptions, close: () => setEditing(null), save: async (value) => { const result = await action({ action: editing.initial ? 'mission.update' : 'mission.create', ...(editing.initial ? { id: editing.initial.id, revision: editing.initial.revision } : {}), mission: value }); if (result) { setEditing(null); setSelected(result.mission.id); } } }) : null,
        editing?.type === 'gallery' ? h(Gallery, { cards: data?.gallery ?? [], close: () => setEditing(null), pick: async (templateId) => { const result = await action({ action: 'mission.fromGallery', templateId }); if (result?.mission) { setEditing(null); setSelected(result.mission.id); } } }) : null,
        comparing ? h(Compare, { key: `${comparing.a}:${comparing.b}`, runs: allRuns.filter((r) => r.workflowId === comparing.workflowId), first: comparing.a, second: comparing.b, close: () => setComparing(null), gone: reload }) : null,
        editing?.type === 'issue' ? h(IssueForm, { workspaces: workspaceOptions, close: () => setEditing(null), save: async (value) => { const result = await action({ action: 'mission.fromIssue', ...value }); if (result?.mission) { setEditing(null); setSelected(result.mission.id); } } }) : null,
        editing?.type === 'workflow' ? h(WorkflowEditor, { key: editing.initial?.id ?? 'new-w', initial: editing.initial, workspaces: workspaceOptions, models: modelOptions, action, close: () => setEditing(null), save: async (value) => { const result = await action({ action: value.sessionId ? 'workflow.fromSession' : 'workflow.save', ...(editing.initial ? { id: editing.initial.id, revision: editing.initial.revision } : {}), ...value }); if (result) setEditing(null); } }) : null,
        mission ? h(MissionDetail, { key: mission.id, mission, missions: data.missions, runs: allRuns.filter((r) => r.missionId === mission.id), compare, action, openSession, close: () => setSelected(null), edit: () => { setEditing({ type: 'mission', initial: mission }); setSelected(null); } }) : null,
        sharing ? h(WorkflowShare, { key: 'share-' + sharing.id, workflow: sharing, action, close: () => setSharing(null) }) : null,
        runner ? h(WorkflowRunner, { key: runner.id, workflow: runner, action, close: () => setRunner(null) }) : null,
        tab === 'missions' && data ? h('div', null, h('div', { className: 'vm-row' }, button('New mission', () => setEditing({ type: 'mission' }), busy), button('Ready-made missions', () => { setSelected(null); setEditing({ type: 'gallery' }); }, busy), button('From a GitHub issue', () => setEditing({ type: 'issue' }), busy), button('Import a mission file', () => fileInput.current?.click(), busy), h('input', { ref: fileInput, type: 'file', accept: 'application/json,.json', hidden: true, 'aria-label': 'Mission file', 'data-testid': 'mission-file', onChange: (e) => { const file = e.target.files?.[0]; e.target.value = ''; importFile(file); } })), data.issueWatch ? h(IssueWatch, { watch: data.issueWatch, action }) : null, h(Numbers, { numbers: data.numbers, action, open: (id) => { setEditing(null); setSelected(id); } }), !data.missions.length ? h('p', null, 'Create a mission with an objective and concrete acceptance checks.') : null, h('div', { className: 'vm-grid' }, [...data.missions].reverse().map((m) => h('article', { className: 'vm-card', key: m.id }, h('h3', null, m.title), badge(m.budgetUse?.paused ? 'paused on budget' : data.runs.some((r) => r.missionId === m.id && waitStepOf(r)) ? 'Waiting for you' : m.status), /* As the list of runs says it: a quiet run that waits is told to nobody. */ !m.budgetUse?.paused && data.runs.some((r) => r.missionId === m.id && r.quiet && waitStepOf(r)) ? [' ', h('span', { key: 'quiet', className: 'vm-badge', 'data-testid': 'mission-quiet-waits' }, 'Quiet: answer here')] : null, h('p', null, m.objective.slice(0, 200)), h(Budget, { use: m.budgetUse }), m.recurrence?.enabled ? h('p', { className: 'vm-muted' }, `${m.recurrence.label}. ${nextRunText(m.recurrence)}`) : null, m.chain ? h('p', { className: 'vm-muted' }, `${m.chain.label}.`) : null, h('p', { className: 'vm-muted' }, `${m.kind} · ${m.sessionIds.length} sessions · ${m.checks.length} checks`), button('Open mission', () => setSelected(m.id)))))) : null,
        tab === 'workflows' && data ? h('div', null, button('New reusable workflow', () => setEditing({ type: 'workflow' }), busy), h('div', { className: 'vm-grid' }, data.workflows.map((w) => h('article', { className: 'vm-card', key: w.id }, h('h3', null, w.name), h('p', { className: 'vm-muted' }, `${w.versions.length} versions · ${w.versions.at(-1).steps.length} steps${w.versions.at(-1).inputs?.length ? ` · ${w.versions.at(-1).inputs.length} inputs` : ''}${w.versions.at(-1).note ? ` · ${w.versions.at(-1).note}` : ''}`), h('p', null, !w.stats?.runs ? 'Not run yet.' : w.stats.rate === null ? `${w.stats.runs} ${w.stats.runs === 1 ? 'run' : 'runs'}, none ended yet.` : `${w.stats.rate}% verified (${w.stats.verified} of ${w.stats.ended} ended ${w.stats.ended === 1 ? 'run' : 'runs'}).`), w.stats?.recent?.length ? h('details', null, h('summary', null, 'Last runs'), w.stats.recent.map((r) => h('p', { key: r.id, className: 'vm-muted' }, `${r.at ? new Date(r.at).toLocaleString() : ''} · version ${r.version} · ${String(r.status).replaceAll('_', ' ')}`)), button('Open the runs', () => setTab('runs'))) : null, h('div', { className: 'vm-row' }, button('Preview / run', () => setRunner(w)), button('New version', () => setEditing({ type: 'workflow', initial: w })), button('Share in a room', () => setSharing(w))))))) : null,
        tab === 'runs' && data ? h('div', null, h(Night, { data, action }), !data.runs.length ? h('p', null, 'Mission and workflow runs will appear here with their evidence and recovery actions.') : null, [...data.runs].reverse().map((run) => h(RunCard, { key: run.id, run, previous: allRuns.slice(0, allRuns.findIndex((r) => r.id === run.id)).findLast((r) => r.workflowId === run.workflowId), compare, action, openSession }))) : null));
    }
    const Icon = () => h('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7 }, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'm7 12 3 3 7-7' }));
    function apply(ctx) {
      /* Listed in the command palette of the core (Vertex Server's workbench). */ if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === 'missions')) panels.push(['missions', 'Missions']); }
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'missions', order: 11, label: () => 'Missions' }, Icon));
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'missions', inject: () => ({ openSession: (id) => ctx.uiWorkspace.openSession(id) }) }, Page));
    }
    return { inject: ['slots', 'uiWorkspace', 'layout'], apply };
  },
});
