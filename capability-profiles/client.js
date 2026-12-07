window.__ModuleLoader__.load({
  id: '@local/capability-profiles',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect } = React;
    const api = async (path, body) => {
      const response = await fetch(`/api/capability-profiles/${path}`, { credentials: 'same-origin', ...(body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) } : {}) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error ?? `Request failed (${response.status})`);
      return value;
    };
    const button = (label, onClick, disabled) => h('button', { type: 'button', onClick, disabled, style: { padding: '8px 12px', border: '1px solid var(--dsw-alias-border-default, #7775)', borderRadius: 7, background: 'transparent', color: 'inherit', cursor: disabled ? 'default' : 'pointer' } }, label);
    const field = { width: '100%', padding: 9, borderRadius: 6, boxSizing: 'border-box', background: 'var(--dsw-alias-background-secondary, transparent)', color: 'inherit', border: '1px solid var(--dsw-alias-border-default, #7775)' };
    function Page({ openSession }) {
      const [state, setState] = useState(null);
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      const [edit, setEdit] = useState(null);
      const [filter, setFilter] = useState('');
      const [sessionId, setSession] = useState('');
      const [profileId, setProfile] = useState('');
      const [discovery, setDiscovery] = useState(null);
      const load = () => api('state').then(setState).catch((e) => setError(e.message));
      useEffect(() => { let alive = true; api('state').then((v) => { if (alive) setState(v); }).catch((e) => { if (alive) setError(e.message); }); return () => { alive = false; }; }, []);
      const act = async (body) => { setBusy(true); setError(''); try { const result = await api('act', body); await load(); return result; } catch (e) { setError(e.message); return null; } finally { setBusy(false); } };
      const save = async () => { if (await act({ action: 'profile.save', id: edit.id, revision: edit.revision, profile: edit })) setEdit(null); };
      const binding = state?.bindings?.[sessionId];
      return h('main', { className: 'vcp', style: { maxWidth: 1000, margin: '0 auto', padding: '24px 16px', color: 'var(--dsw-alias-text-primary, inherit)', overflow: 'auto', height: '100%', boxSizing: 'border-box' } },
        h('h1', null, 'Capabilities'),
        h('p', null, 'Choose the tools a session may use, and discover connector tools when needed.'),
        error && h('p', { role: 'alert', style: { color: '#c44' } }, error),
        !state ? h('p', null, 'Loading profiles…') : h(React.Fragment, null,
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, button('New profile', () => setEdit({ name: '', mode: 'limited', lazyTools: true, tools: [] }), busy), button('Refresh', load, busy)),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 12, margin: '16px 0' } },
            state.profiles.map((p) => h('article', { key: p.id, style: { border: '1px solid #8885', padding: 16, borderRadius: 10 } },
              h('strong', null, p.name), h('p', null, `${p.mode === 'limited' ? 'Selected tools only' : 'Normal tool permissions'} · Revision ${p.revision}`),
              h('p', null, p.lazyTools ? 'Connector tools discovered on demand' : 'Full permitted connector catalog'),
              h('div', { style: { display: 'flex', gap: 8 } }, button('Edit', () => setEdit({ ...p }), busy), button('Delete', async () => { if (window.confirm(`Delete “${p.name}”? Existing sessions retain their policy.`)) await act({ action: 'profile.delete', id: p.id, revision: p.revision }); }, busy))))),
          state.profiles.length === 0 && h('p', null, 'Create a profile to select permitted tools or enable on-demand discovery.'),
          edit && h('section', { 'aria-label': 'Edit capability profile', style: { border: '1px solid #8885', padding: 16, borderRadius: 10, marginBottom: 24 } },
            h('h2', null, edit.id ? 'Edit profile' : 'New profile'),
            h('label', null, 'Name', h('input', { value: edit.name, maxLength: 120, style: field, onChange: (e) => setEdit({ ...edit, name: e.target.value }) })),
            h('label', { style: { display: 'block', marginTop: 12 } }, 'Tool access', h('select', { style: field, value: edit.mode, onChange: (e) => setEdit({ ...edit, mode: e.target.value }) }, h('option', { value: 'limited' }, 'Only selected connector tools'), h('option', { value: 'unrestricted' }, 'Normal tool permissions'))),
            edit.mode === 'limited' && h('p', null, 'Shell, local files, code execution, delegation, and configuration tools are unavailable. Use the Standard preset. Select the exact connector operations this task needs.'),
            h('label', { style: { display: 'block', margin: '12px 0' } }, h('input', { type: 'checkbox', checked: edit.lazyTools, onChange: (e) => setEdit({ ...edit, lazyTools: e.target.checked }) }), ' Discover connector tools on demand'),
            edit.mode === 'limited' && h(React.Fragment, null,
              h('input', { 'aria-label': 'Filter connector tools', placeholder: 'Find connector tools', value: filter, style: field, onChange: (e) => setFilter(e.target.value) }),
              h('div', { style: { maxHeight: 280, overflow: 'auto', margin: '12px 0' } }, state.tools.filter((t) => `${t.name} ${t.description}`.toLowerCase().includes(filter.toLowerCase())).map((t) => h('label', { key: t.name, style: { display: 'block', padding: '6px 0' } }, h('input', { type: 'checkbox', checked: edit.tools.includes(t.name), onChange: (e) => setEdit({ ...edit, tools: e.target.checked ? [...edit.tools, t.name] : edit.tools.filter((x) => x !== t.name) }) }), ' ', h('code', null, t.name), h('small', { style: { display: 'block', marginLeft: 22 } }, (t.description ?? '').slice(0, 180))))),
              state.tools.length === 0 && h('p', null, 'No connector tools are registered. Connect a server in Settings first.')),
            h('p', null, 'Editing a profile creates a new revision. Existing sessions keep the version they started with.'),
            h('div', { style: { display: 'flex', gap: 8 } }, button('Save profile', save, busy || !edit.name.trim()), button('Cancel', () => setEdit(null), busy))),
          h('section', null, h('h2', null, 'Session access'),
            h('p', null, 'Bind a profile before a session starts. Child sessions inherit its permissions.'),
            h('label', null, 'Session', h('select', { value: sessionId, onChange: (e) => { setSession(e.target.value); setDiscovery(null); }, style: field }, h('option', { value: '' }, 'Select a session'), state.sessions.map((s) => h('option', { key: s.id, value: s.id }, s.title || s.id)))),
            h('label', { style: { display: 'block', marginTop: 12 } }, 'Profile', h('select', { value: profileId, onChange: (e) => setProfile(e.target.value), style: field }, h('option', { value: '' }, 'Default permissions'), state.profiles.map((p) => h('option', { key: p.id, value: p.id }, p.name)))),
            binding && h('p', null, `Effective: ${binding.policy.name} · Revision ${binding.policy.revision}${binding.locked ? ' · Fixed for this session' : ''}`),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 } },
              button('Apply to session', () => act({ action: 'session.bind', sessionId, profileId: profileId || null }), busy || !sessionId || binding?.locked),
              button('Open session', () => openSession(sessionId), !sessionId),
              button('Discover tools', async () => { const result = await act({ action: 'session.discover', sessionId, query: filter, limit: 8 }); if (result) setDiscovery(result); }, busy || !sessionId)),
            discovery && h('div', { style: { marginTop: 12 } }, h('p', null, `${discovery.matches} matching tools; ${discovery.visible} made available.`), discovery.tools.map((t) => h('p', { key: t.name }, h('code', null, t.name), ', ', (t.description ?? '').slice(0, 150)))))
        ));
    }
    function apply(ctx) {
      const openSession = (id) => ctx.uiWorkspace.openSession(id);
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'capability-profiles', order: 23, label: () => 'Capabilities' }, () => h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M12 3l7 3v5c0 4.500-3 8-7 10-4-2-7-5.500-7-10V6z' }))));
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'capability-profiles', inject: () => ({ openSession }) }, Page));
    }
    return { inject: ['slots', 'uiWorkspace'], apply };
  },
});
