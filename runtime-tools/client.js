window.__ModuleLoader__.load({
  id: '@local/runtime-tools',
  factory: (require) => {
    const React = require('react'), h = React.createElement;
    const { useState, useEffect } = React;
    const css = `.vrt{height:100%;overflow:auto;padding:28px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font:14px/1.5 system-ui}.vrt header{display:flex;gap:12px;align-items:center;justify-content:space-between}.vrt h1{font-size:23px;margin:0}.vrt h2{font-size:17px;margin:0 0 12px}.vrt p{color:var(--dsw-alias-label-secondary)}.vrt-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:18px;margin:20px 0}.vrt-card{border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);border-radius:14px;padding:18px}.vrt label{display:grid;gap:6px;margin:10px 0}.vrt input,.vrt select,.vrt textarea{width:100%;box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:8px;color:inherit;padding:9px;font:inherit}.vrt textarea{min-height:95px;resize:vertical}.vrt button,.vrt a.vrt-button{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:8px;color:inherit;padding:8px 12px;font:inherit;cursor:pointer;text-decoration:none}.vrt button:disabled{opacity:.5;cursor:default}.vrt-row{display:flex;gap:9px;align-items:center;flex-wrap:wrap}.vrt-row strong{flex:1}.vrt-status{font-size:12px;border-radius:20px;padding:3px 9px;background:var(--dsw-alias-bg-layer-1)}.vrt pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:280px;overflow:auto;font-size:12px;background:var(--dsw-alias-bg-layer-1);padding:12px;border-radius:8px}.vrt .vrt-error{color:var(--dsw-alias-state-error-primary)}.vrt small{color:var(--dsw-alias-label-secondary)}.vrt-check{border-top:1px solid var(--dsw-alias-border-l3);padding:9px 0}.vrt-check strong{display:block}.vrt iframe{width:100%;height:500px;border:1px solid var(--dsw-alias-border-l3);background:white}.vrt-empty{padding:15px 0;color:var(--dsw-alias-label-secondary)}@media(max-width:600px){.vrt{padding:16px}.vrt-grid{grid-template-columns:1fr}.vrt iframe{height:350px}}`;
    const call = async (path, body) => {
      const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`); return result;
    };
    function Page({ openSession }) {
      const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
      const [environmentId, setEnvironment] = useState(''), [sessionId, setSession] = useState(''), [tools, setTools] = useState('bash, python3, git');
      const [command, setCommand] = useState(''), [previewCommand, setPreviewCommand] = useState(''), [port, setPort] = useState(3000), [shown, setShown] = useState(null), [log, setLog] = useState(null);
      const load = async () => { try { setData(await call('/api/runtime-tools/state')); } catch (e) { setError(e.message); } };
      useEffect(() => { let active = true; const refresh = () => { if (active && !document.hidden) void load(); }; refresh(); const timer = setInterval(refresh, 3000); return () => { active = false; clearInterval(timer); }; }, []);
      const act = async (body) => { setBusy(true); setError(''); try { const result = await call('/api/runtime-tools/act', body); await load(); return result; } catch (e) { setError(e.message); } finally { setBusy(false); } };
      const sessionField = h('label', null, 'Session workspace', h('select', { 'aria-label': 'Session workspace', value: sessionId, onChange: (e) => setSession(e.target.value) }, h('option', { value: '' }, 'Choose a session'), ...(data?.sessions ?? []).map((session) => h('option', { key: session.id, value: session.id }, session.title || session.id))));
      const jobCard = (job) => h('article', { className: 'vrt-card', key: job.id },
        h('div', { className: 'vrt-row' }, h('strong', null, job.command), h('span', { className: 'vrt-status' }, job.status)),
        h('small', null, new Date(job.startedAt).toLocaleString()), job.error ? h('p', { className: 'vrt-error' }, job.error) : null,
        job.output ? h('pre', null, job.output) : null,
        h('div', { className: 'vrt-row' }, h('button', { onClick: () => openSession(job.sessionId) }, 'Open session'), h('button', { onClick: async () => { try { setLog((await call(`/api/runtime-tools/log?id=${encodeURIComponent(job.id)}`)).job); } catch (e) { setError(e.message); } } }, 'Full retained log'), ['starting', 'running'].includes(job.status) ? h('button', { disabled: busy, onClick: () => act({ action: 'cancel', id: job.id }) }, 'Cancel') : null));
      return h('main', { className: 'vrt', 'data-testid': 'runtime-tools-page' }, h('style', null, css),
        h('header', null, h('h1', null, 'Runners & previews'), h('button', { onClick: load }, 'Refresh')),
        h('p', null, 'Check an environment, run a bounded command in a session’s workspace, or preview its app. Configure SSH runners in the new-session environment picker.'),
        error ? h('p', { role: 'alert', className: 'vrt-error' }, error) : null,
        // A remote Files panel or terminal that runtime-tools refused to bind on this dsh version (surfaces.js).
        ...Object.entries(data?.surfaces ?? {}).filter(([, surface]) => surface.state === 'refused' || surface.state === 'missing').map(([key, surface]) => h('p', { role: 'alert', className: 'vrt-error', key: `surface-${key}`, 'data-surface': key }, surface.reason)),
        h('div', { className: 'vrt-grid' },
          h('section', { className: 'vrt-card' }, h('h2', null, 'Environment preflight'),
            h('label', null, 'Environment', h('select', { 'aria-label': 'Environment', value: environmentId, onChange: (e) => setEnvironment(e.target.value) }, h('option', { value: '' }, 'Choose an environment'), ...(data?.environments ?? []).map((env) => h('option', { key: env.id, value: env.id }, `${env.name} · ${env.kind}`)))),
            h('label', null, 'Required executables', h('input', { 'aria-label': 'Required executables', value: tools, onChange: (e) => setTools(e.target.value) })),
            h('button', { disabled: busy || !environmentId, onClick: () => act({ action: 'preflight', environmentId, tools: tools.split(',').map((t) => t.trim()).filter(Boolean) }) }, busy ? 'Checking…' : 'Check readiness'),
            ...(data?.checks ?? []).filter((check) => check.environmentId === environmentId).flatMap((record) => record.checks.map((check, i) => h('div', { className: 'vrt-check', key: `${record.id}:${i}` }, h('strong', null, `${check.name} · ${check.status}`), h('small', null, check.message))))),
          h('section', { className: 'vrt-card' }, h('h2', null, 'Run in a session'), sessionField,
            h('label', null, 'Command', h('textarea', { 'aria-label': 'Command', value: command, placeholder: 'git status --short', onChange: (e) => setCommand(e.target.value) })),
            h('small', null, 'The selected session determines the runner and working directory. Commands run with its configured environment variables.'),
            h('div', null, h('button', { disabled: busy || !sessionId || !command.trim(), onClick: () => act({ action: 'run', sessionId, command, timeoutMs: 120000 }) }, 'Run command'))),
          h('section', { className: 'vrt-card' }, h('h2', null, 'Start an app preview'), sessionField,
            h('label', null, 'Start command', h('textarea', { 'aria-label': 'Start command', value: previewCommand, placeholder: 'npm run dev -- --host 127.0.0.1 --port "$PORT" --base "$VERTEX_PREVIEW_BASE"', onChange: (e) => setPreviewCommand(e.target.value) })),
            h('label', null, 'App port', h('input', { 'aria-label': 'App port', type: 'number', min: 1024, max: 65535, value: port, onChange: (e) => setPort(Number(e.target.value)) })),
            h('small', null, 'The app receives PORT, HOST and VERTEX_PREVIEW_BASE. Configure its asset base path accordingly. Preview pages are isolated from harness cookies; WebSocket hot reload is unavailable.'),
            h('div', null, h('button', { disabled: busy || !sessionId || !previewCommand.trim(), onClick: async () => { const result = await act({ action: 'preview.start', sessionId, command: previewCommand, port }); if (result?.preview?.status === 'ready') setShown(result.preview); } }, 'Start preview')))),
        h('h2', null, 'App previews'),
        ...(data?.previews ?? []).map((preview) => h('section', { className: 'vrt-card', key: preview.id }, h('div', { className: 'vrt-row' }, h('strong', null, preview.command), h('span', { className: 'vrt-status' }, preview.status), preview.status === 'ready' ? h('button', { onClick: () => setShown(preview) }, 'View') : null, ['ready', 'starting'].includes(preview.status) ? h('button', { onClick: () => act({ action: 'preview.stop', id: preview.id }) }, 'Stop') : null), preview.error ? h('p', { className: 'vrt-error' }, preview.error) : null)),
        !data?.previews?.length ? h('div', { className: 'vrt-empty' }, 'No app previews yet.') : null,
        shown ? h('section', { className: 'vrt-card' }, h('div', { className: 'vrt-row' }, h('strong', null, 'Isolated app preview'), h('button', { onClick: () => setShown(null) }, 'Close')), h('iframe', { title: 'App preview', src: shown.url, sandbox: 'allow-scripts allow-forms allow-modals allow-downloads' })) : null,
        h('h2', null, 'Runtime jobs'), h('div', { className: 'vrt-grid' }, ...(data?.jobs ?? []).map(jobCard)), !data?.jobs?.length ? h('div', { className: 'vrt-empty' }, 'No runtime jobs yet.') : null,
        log ? h('section', { className: 'vrt-card' }, h('div', { className: 'vrt-row' }, h('strong', null, 'Retained output'), h('button', { onClick: () => setLog(null) }, 'Close')), h('pre', null, log.output || '(no output)')) : null);
    }
    const Icon = () => h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M4 5h16v11H4zM7 9l2.500 2L7 13M12 13h4M9 20h6' }));
    return { inject: ['slots', 'uiWorkspace'], apply(ctx) {
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'runtime-tools', order: 22, label: () => 'Runners & previews' }, Icon));
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'runtime-tools', inject: () => ({ openSession: (id) => ctx.uiWorkspace.openSession(id) }) }, Page));
    } };
  },
});
