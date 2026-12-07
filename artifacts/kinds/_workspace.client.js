    // kinds/_workspace.client.js: what every editable artifact shares around its editor, as the
    // Claude app's Docs, Slides, Sheets, Design, Data and Whiteboard (routes: workspace.js).
    //   useWorking(id) -> {running, sessionId}: the agent is working on it (polls /chat-status)
    //   h(WorkingPill, {id})                     the "Working" pill, nothing when idle
    //   h(AskBar, {onAsk(text) -> Promise, onClose, placeholder, busy})  the inline "Describe a change" composer
    //   h(AskButton, {onClick})                  the bottom bar's Ask button
    //   h(TipStage, {type})                      the animated tips in the centre of a new artifact
    const WS_CSS = '.vxw-pill{display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 12px;border-radius:999px;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));box-shadow:0 2px 10px rgba(0,0,0,.08);font-size:12.5px;color:var(--dsw-alias-label-secondary,#555)}'
      + '.vxw-pill i{width:8px;height:8px;border-radius:50%;background:#d97757;animation:vxw-pulse 1.2s ease-in-out infinite}@keyframes vxw-pulse{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}'
      + '.vxw-ask{width:min(560px,calc(100vw - 32px));box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:16px;background:var(--dsw-alias-bg-base,#fff);box-shadow:0 10px 34px rgba(0,0,0,.14);padding:10px 12px 8px}'
      + '.vxw-ask textarea{display:block;width:100%;min-height:44px;max-height:180px;resize:none;border:0;outline:0;background:transparent;color:inherit;font:14px/1.45 inherit;font-family:inherit;padding:2px}'
      + '.vxw-ask-row{display:flex;align-items:center;gap:6px;margin-top:4px}.vxw-ask-row span{flex:1}.vxw-ib{width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:inherit;display:grid;place-items:center;cursor:pointer}.vxw-ib:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}'
      + '.vxw-send{width:30px;height:30px;border-radius:9px;border:0;background:#d97757;color:#fff;display:grid;place-items:center;cursor:pointer}.vxw-send:disabled{opacity:.4;cursor:default}'
      + '.vxw-askwrap{position:absolute;left:50%;bottom:74px;transform:translateX(-50%);z-index:20;display:flex;flex-direction:column;align-items:center;gap:8px}'
      + '.vxw-askbtn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;font-size:13.5px;cursor:pointer}.vxw-askbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}'
      + '.vxw-tips{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;pointer-events:none;color:var(--dsw-alias-label-secondary,#6b6b6b)}'
      + '.vxw-tips svg{width:220px;height:150px;overflow:visible}.vxw-tip{max-width:340px;text-align:center;font-size:14px;line-height:1.45;min-height:42px;animation:vxw-fade .6s ease}.vxw-tip b{display:block;color:var(--dsw-alias-label-primary,#222);font-weight:600;margin-bottom:2px}'
      + '.vxw-dots{display:flex;gap:6px}.vxw-dots i{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.25}.vxw-dots i.on{opacity:.7}'
      + '@keyframes vxw-fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}'
      + '@keyframes vxw-drop{0%{opacity:0;transform:translateY(-14px) rotate(-6deg)}20%,80%{opacity:1;transform:none}100%{opacity:0}}'
      + '@keyframes vxw-draw{0%{stroke-dashoffset:260}45%,85%{stroke-dashoffset:0}100%{stroke-dashoffset:0;opacity:0}}'
      + '@keyframes vxw-grow{0%,10%{transform:scaleY(.1)}40%,85%{transform:scaleY(1)}100%{transform:scaleY(1);opacity:0}}'
      + '@keyframes vxw-type{0%{width:0}40%,85%{width:var(--w)}100%{width:var(--w);opacity:0}}'
      + '@keyframes vxw-cell{0%,15%{fill:transparent}35%,85%{fill:var(--c)}100%{fill:var(--c);opacity:0}}'
      + '.vxw-s>*{transform-box:fill-box;transform-origin:center bottom}'
      + '@media (prefers-reduced-motion:reduce){.vxw-s *{animation:none!important}}';
    function ensureWorkspaceStyle() {
      if (document.getElementById('vxw-style')) return;
      const style = document.createElement('style'); style.id = 'vxw-style'; style.textContent = WS_CSS; document.head.appendChild(style);
    }
    function useWorking(id) {
      const [state, setState] = useState({running: false, sessionId: null});
      useEffect(() => {
        if (!id) return undefined;
        let live = true;
        const tick = () => { if (!document.hidden) get('/chat-status?id=' + encodeURIComponent(id)).then((d) => { if (live) setState((s) => (s.running === Boolean(d.running) && s.sessionId === d.sessionId ? s : {running: Boolean(d.running), sessionId: d.sessionId || null})); }, () => {}); };
        tick();
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);
      return state;
    }
    function WorkingPill({id, running}) {
      ensureWorkspaceStyle();
      const w = useWorking(running === undefined ? id : null);
      const on = running === undefined ? w.running : running;
      return on ? h('span', {className: 'vxw-pill', role: 'status', 'data-testid': 'artifact-working'}, h('i'), 'Working') : null;
    }
    function AskButton({onClick, label = 'Ask'}) {
      ensureWorkspaceStyle();
      return h('button', {type: 'button', className: 'vxw-askbtn', onClick, 'data-testid': 'artifact-ask', title: 'Ask the agent to change it'},
        h('svg', {width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'})), label);
    }
    // The inline composer above the bottom bar: "Describe a change", + (attach a file to the
    // chat), the microphone (browser dictation when there is one), and send / stop.
    function AskBar({id, onAsk, onClose, placeholder = 'Describe a change', busy = false}) {
      ensureWorkspaceStyle();
      const [text, setText] = useState('');
      const [sending, setSending] = useState(false);
      const [error, setError] = useState('');
      const [listening, setListening] = useState(false);
      const fileRef = useRef(null);
      const working = useWorking(id);
      const send = async () => {
        const t = text.trim();
        if (!t || sending) return;
        setSending(true); setError('');
        try { await onAsk(t); setText(''); } catch (e) { setError(e.message); }
        setSending(false);
      };
      const stop = async () => { try { await post('/chat-stop', {id}); } catch (e) { setError(e.message); } };
      const dictate = () => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) { setError('Dictation is not available in this browser.'); return; }
        const r = new SR(); r.interimResults = false;
        r.onresult = (e) => setText((v) => (v ? v + ' ' : '') + e.results[0][0].transcript);
        r.onend = () => setListening(false);
        setListening(true); r.start();
      };
      const attach = async (file) => {
        if (!file) return;
        try {
          const base64 = await new Promise((done, fail) => { const fr = new FileReader(); fr.onload = () => done(String(fr.result).split(',')[1] || ''); fr.onerror = () => fail(new Error('Could not read the file.')); fr.readAsDataURL(file); });
          await post('/start', {id, filename: file.name, base64, text: text.trim()});
          setText('');
        } catch (e) { setError(e.message); }
      };
      const running = working.running || busy;
      return h('div', {className: 'vxw-askwrap'},
        running ? h(WorkingPill, {running: true}) : null,
        h('div', {className: 'vxw-ask', 'data-testid': 'artifact-askbar'},
          h('textarea', {autoFocus: true, rows: 2, value: text, placeholder, 'aria-label': placeholder, onChange: (e) => setText(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } if (e.key === 'Escape') onClose?.(); }}),
          error ? h('div', {role: 'alert', style: {fontSize: 12, color: '#b42318'}}, error) : null,
          h('div', {className: 'vxw-ask-row'},
            h('input', {ref: fileRef, type: 'file', hidden: true, onChange: (e) => { attach(e.target.files?.[0]); e.target.value = ''; }}),
            h('button', {type: 'button', className: 'vxw-ib', 'aria-label': 'Add a file', title: 'Add a file', onClick: () => fileRef.current?.click()}, h('svg', {width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round'}, h('path', {d: 'M12 5v14M5 12h14'}))),
            h('button', {type: 'button', className: 'vxw-ib', 'aria-label': 'Dictate', title: 'Dictate', 'aria-pressed': listening, onClick: dictate}, h('svg', {width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round'}, h('rect', {x: 9, y: 3, width: 6, height: 11, rx: 3}), h('path', {d: 'M5 11a7 7 0 0 0 14 0M12 18v3'}))),
            h('span'),
            onClose ? h('button', {type: 'button', className: 'vxw-ib', 'aria-label': 'Close', title: 'Close', onClick: onClose}, h('svg', {width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round'}, h('path', {d: 'M6 6l12 12M18 6L6 18'}))) : null,
            running && !text.trim()
              ? h('button', {type: 'button', className: 'vxw-send', 'aria-label': 'Stop', title: 'Stop', onClick: stop, 'data-testid': 'artifact-ask-stop'}, h('svg', {width: 12, height: 12, viewBox: '0 0 12 12'}, h('rect', {x: 1, y: 1, width: 10, height: 10, rx: 2, fill: 'currentColor'})))
              : h('button', {type: 'button', className: 'vxw-send', 'aria-label': 'Send', title: 'Send', disabled: !text.trim() || sending, onClick: send, 'data-testid': 'artifact-ask-send'}, h('svg', {width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: 'M12 19V5M5 12l7-7 7 7'}))))));
    }

    // Tips: what each kind can do, shown in the centre of a new (empty) artifact as the Claude
    // app does, one animated scene and one line at a time.
    const TIPS = {
      doc: [['Write together', 'Type, or ask the agent to draft a section. You both edit the same page.'], ['Comment with @Vertex', 'Select text, comment, and mention @Vertex to have the agent answer or fix it.'], ['Tables, checklists, charts', 'Use the bar below to add structure, or paste Markdown.'], ['Every edit is a version', 'Open the history to see who changed what, and go back.']],
      slides: [['Paste your ideas', 'Paste notes or an outline in the chat and the agent turns them into slides.'], ['Start from a file', 'A document, notes or a spreadsheet becomes a deck.'], ['Follow a design system', 'Pick one and every slide uses its colours, type and logo.'], ['Present', 'Play the deck full screen when it is ready.']],
      sheet: [['Import your data', 'CSV, Excel or a Google Sheets link becomes a sheet you can edit.'], ['Formulas', 'SUM, AVERAGE, IF, VLOOKUP and more, computed live.'], ['Ask about a range', 'Select cells and ask the agent to clean, fill or explain them.'], ['Charts', 'Turn a range into a chart in one click.']],
      design: [['Describe an idea', 'Tell the agent what you want and it lays out artboards for you.'], ['Pages and artboards', 'Organise screens, posters or social posts side by side.'], ['Follow a design system', 'Colours, type and components come from the system you pick.'], ['Draw and edit', 'Frames, text, shapes and the pen are in the bar below.']],
      data: [['Bring your numbers', 'Import a CSV or Excel file, or read them through a connector.'], ['Choose a format', 'A dashboard, a visual analysis, a scrollyteller or a short visual.'], ['Ask questions', 'The agent adds charts and KPIs that answer them.'], ['Live filters', 'Filter every widget at once from the bar.']],
      whiteboard: [['Brainstorm', 'Drop sticky notes and let the agent group them.'], ['Sketch', 'Draw shapes and arrows to map an idea.'], ['Ask the agent', 'It adds notes, clusters and diagrams on the board.'], ['Comment', 'Pin a comment anywhere and mention @Vertex.']],
    };
    function TipScene({type, step}) {
      const k = type + '-' + step;
      const A = (delay, extra = {}) => ({style: {animation: extra.anim || 'vxw-drop 4.2s ease-in-out ' + delay + 's both', ...(extra.style || {})}});
      const ink = '#3a3a3a';
      if (type === 'sheet' || (type === 'data' && step % 2 === 0)) {
        const cells = [];
        for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) cells.push(h('rect', {key: r + '-' + c, x: 20 + c * 46, y: 18 + r * 28, width: 44, height: 26, rx: 3, stroke: '#cfd8d3', fill: 'transparent', style: {'--c': ['#d9f2df', '#cde4ff', '#ffe2d3', '#f3e8ff'][(r + c) % 4], animation: 'vxw-cell 4.2s ease ' + ((r * 4 + c) * 0.08) + 's both'}}));
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'}, cells,
          type === 'data' ? [0, 1, 2, 3].map((i) => h('rect', {key: 'b' + i, x: 36 + i * 46, y: 70 - i * 10, width: 24, height: 60 + i * 10, rx: 3, fill: '#d97757', opacity: 0.75, style: {animation: 'vxw-grow 4.2s ease ' + (0.4 + i * 0.15) + 's both'}})) : null);
      }
      if (type === 'data') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          h('path', {d: 'M20 120 L60 90 L100 100 L140 55 L190 35', fill: 'none', stroke: '#c0392b', strokeWidth: 3, strokeLinecap: 'round', style: {strokeDasharray: 260, animation: 'vxw-draw 4.2s ease both'}}),
          [[20, 120], [60, 90], [100, 100], [140, 55], [190, 35]].map(([x, y], i) => h('circle', {key: i, cx: x, cy: y, r: 4, fill: '#c0392b', ...A(0.4 + i * 0.25)})),
          h('path', {d: 'M20 130 H200', stroke: '#ccc'}));
      }
      if (type === 'slides') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          [0, 1, 2].map((i) => h('g', {key: i, ...A(i * 0.35)}, h('rect', {x: 30 + i * 22, y: 20 + i * 18, width: 120, height: 70, rx: 6, fill: '#fff', stroke: '#e0b9a3', strokeWidth: 1.5}),
            h('rect', {x: 42 + i * 22, y: 32 + i * 18, width: 60, height: 8, rx: 2, fill: '#c2521b', opacity: 0.8}), h('rect', {x: 42 + i * 22, y: 48 + i * 18, width: 90, height: 5, rx: 2, fill: '#bbb'}), h('rect', {x: 42 + i * 22, y: 58 + i * 18, width: 70, height: 5, rx: 2, fill: '#bbb'}))));
      }
      if (type === 'design') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          h('path', {d: 'M60 120 Q60 60 110 50 Q160 60 160 120', fill: 'none', stroke: '#6a4fd6', strokeWidth: 2.5, style: {strokeDasharray: 260, animation: 'vxw-draw 4.2s ease both'}}),
          h('path', {d: 'M85 120 H135 M110 50 V30', stroke: ink, strokeWidth: 2.5, strokeLinecap: 'round', style: {strokeDasharray: 260, animation: 'vxw-draw 4.2s ease .6s both'}}),
          h('circle', {cx: 110, cy: 26, r: 6, fill: '#f6c445', ...A(1.2)}),
          h('rect', {x: 30, y: 22, width: 160, height: 108, rx: 4, fill: 'none', stroke: '#c9bff5', strokeDasharray: '4 4', ...A(0)}));
      }
      if (type === 'doc') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          h('rect', {x: 50, y: 10, width: 120, height: 135, rx: 6, fill: '#fff', stroke: '#c9d6f2'}),
          [[64, 28, 70, '#2a62d1', 7], [64, 46, 92, '#999', 5], [64, 58, 84, '#999', 5], [64, 70, 60, '#999', 5], [64, 90, 92, '#999', 5], [64, 102, 76, '#999', 5]].map(([x, y, w, c, hh], i) =>
            h('foreignObject', {key: i, x, y, width: w, height: hh + 2}, h('div', {style: {'--w': w + 'px', height: hh, background: c, borderRadius: 2, opacity: 0.8, animation: 'vxw-type 4.2s ease ' + (i * 0.25) + 's both'}}))));
      }
      // Whiteboard and the default: sticky notes landing one by one.
      const notes = [[40, 30, '#fde68a'], [110, 22, '#bbf7d0'], [70, 82, '#bfdbfe'], [140, 78, '#fbcfe8']];
      return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
        notes.map(([x, y, c], i) => h('g', {key: i, ...A(i * 0.4)}, h('rect', {x, y, width: 54, height: 50, rx: 3, fill: c}), h('rect', {x: x + 8, y: y + 14, width: 34, height: 4, rx: 2, fill: ink, opacity: 0.35}), h('rect', {x: x + 8, y: y + 24, width: 26, height: 4, rx: 2, fill: ink, opacity: 0.35}))));
    }
    function TipStage({type = 'doc'}) {
      ensureWorkspaceStyle();
      const tips = TIPS[type] || TIPS.doc;
      const [step, setStep] = useState(0);
      useEffect(() => { const t = setInterval(() => setStep((s) => (s + 1) % tips.length), 4200); return () => clearInterval(t); }, [tips.length]);
      const [title, line] = tips[step];
      return h('div', {className: 'vxw-tips', 'aria-live': 'polite', 'data-testid': 'artifact-tips'},
        h(TipScene, {type, step}),
        h('div', {key: step, className: 'vxw-tip'}, h('b', null, title), line),
        h('div', {className: 'vxw-dots', 'aria-hidden': 'true'}, tips.map((_, i) => h('i', {key: i, className: i === step ? 'on' : ''}))));
    }
