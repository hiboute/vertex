window.__ModuleLoader__.load({
  id: '@vertex-harness/voice-studio',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;
    const css = `.vvs{height:100%;overflow:auto;padding:28px 32px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font:14px/1.5 system-ui}
.vvs header{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}.vvs header>div{flex:1}.vvs h1{font-size:24px;margin:0}.vvs h2{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-secondary,#777);margin:22px 0 8px;font-weight:500}
.vvs p{color:var(--dsw-alias-label-secondary,#777);margin:4px 0}.vvs-grid{display:grid;grid-template-columns:minmax(240px,320px) 1fr;gap:22px;margin-top:16px}
.vvs-card{border:1px solid var(--dsw-alias-border-l3,#8884);background:var(--dsw-alias-bg-base,Canvas);border-radius:12px;padding:14px}
.vvs-voice{cursor:pointer;display:block;width:100%;text-align:left;margin-bottom:8px;font:inherit;color:inherit}.vvs-voice.on{border-color:var(--dsw-alias-brand-primary,#3b6ff0);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary,#3b6ff0)}
.vvs-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.vvs-row strong{flex:1}.vvs-av{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:12px;flex:none}
.vvs-tag{font-size:12px;border-radius:20px;padding:2px 9px;background:var(--dsw-alias-bg-layer-1,#8881);color:var(--dsw-alias-label-secondary,#777)}
.vvs small,.vvs .vvs-muted{color:var(--dsw-alias-label-secondary,#777);font-size:12.5px}
.vvs input,.vvs select,.vvs textarea{box-sizing:border-box;background:var(--dsw-alias-bg-layer-1,#8881);border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:8px;color:inherit;padding:8px 10px;font:inherit}
.vvs textarea{width:100%;min-height:110px;resize:vertical}.vvs label{display:grid;gap:5px;margin:10px 0}
.vvs button{background:var(--dsw-alias-bg-layer-1,#8881);border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:8px;color:inherit;padding:7px 12px;font:inherit;cursor:pointer}.vvs button:disabled{opacity:.5;cursor:default}
.vvs button.vvs-p{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#3b6ff0));border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}.vvs button.vvs-p:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#3b6ff0))}.vvs .vvs-err{color:var(--dsw-alias-state-error-primary,#d33)}
.vvs audio{height:34px;flex:1;min-width:180px}.vvs-gen{display:flex;gap:12px;align-items:center;margin-bottom:8px;flex-wrap:wrap}.vvs-gen>div{width:240px;min-width:0}.vvs-gen .vvs-txt{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vvs-bar b{display:block;height:100%;background:var(--dsw-alias-brand-primary,#3b6ff0);transition:width .4s}.vvs-power{display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap;margin-top:16px;max-width:760px}.vvs-power>div{flex:1;min-width:260px}.vvs-power ol{margin:8px 0 0;padding-left:20px;color:var(--dsw-alias-label-secondary,#777)}.vvs-power li{margin:3px 0}.vvs-power h3{margin:0;font-size:16px}
.vvs-bar{height:5px;border-radius:4px;background:var(--dsw-alias-bg-layer-1,#8881);overflow:hidden;margin-top:6px}.vvs-bar i{display:block;height:100%;width:40%;background:var(--dsw-alias-brand-primary,#3b6ff0);animation:vvsbar 1.4s ease-in-out infinite}
@keyframes vvsbar{0%{margin-left:-40%}100%{margin-left:100%}}
.vvs-dialog{position:fixed;inset:0;background:#0006;display:grid;place-items:center;z-index:50}.vvs-dialog>.vvs-card{width:min(560px,92vw);max-height:88vh;overflow:auto}
.vvs-tabs{display:flex;gap:6px;margin:8px 0}.vvs-tabs button.on{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#3b6ff0));border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}
.vvs-model{display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l3,#8884)}.vvs-model strong{flex:1;font-weight:500}.vvs a{text-decoration:none;color:inherit}
.vvs-eng{display:inline-flex;gap:4px;margin:8px 0 2px;padding:3px;border-radius:10px;background:var(--dsw-alias-bg-layer-1,#8881)}.vvs-eng button{border:0;background:transparent;padding:5px 12px;border-radius:7px}.vvs-eng button.on{background:var(--dsw-alias-bg-base,Canvas);box-shadow:0 1px 2px #0002;font-weight:500}
.vvs-presets{display:grid;grid-template-columns:1fr 1fr;gap:6px}.vvs-presets .vvs-voice{margin:0;padding:8px 10px}
.vvs-tr{margin-top:10px}.vvs-tr>.vvs-row{gap:10px}.vvs label.vvs-check{display:inline-flex;align-items:center;gap:6px;margin:0;cursor:pointer}.vvs-check input{accent-color:var(--dsw-alias-brand-primary,#3b6ff0)}.vvs-warn{color:var(--dsw-alias-state-warning-primary,#b45309)}.vvs .vvs-ok{color:var(--dsw-alias-state-success-primary,#15803d)}.vvs p.vvs-warn{color:var(--dsw-alias-state-warning-primary,#b45309)}.vvs-script{font-size:16px;line-height:1.6;margin:8px 0}
@media(max-width:760px){.vvs{padding:16px}.vvs header>div{flex-basis:100%}.vvs-grid{grid-template-columns:1fr}.vvs-gen>div{width:100%}}`;
    const COLORS = ['#3b6ff0', '#16a34a', '#d97706', '#9333ea', '#db2777', '#0891b2'];
    const ENGINE_LABEL = { qwen: 'Qwen3-TTS', qwen_custom_voice: 'Qwen CustomVoice', qwen_voice_design: 'Qwen VoiceDesign', luxtts: 'LuxTTS', chatterbox: 'Chatterbox Multilingual', chatterbox_turbo: 'Chatterbox Turbo', tada: 'TADA', kokoro: 'Kokoro', omnivoice: 'OmniVoice' };
    const LANG = { en: 'English', fr: 'Français', de: 'Deutsch', es: 'Español', it: 'Italiano', pt: 'Português', nl: 'Nederlands', ja: '日本語', zh: '中文', ko: '한국어', ru: 'Русский', ar: 'العربية', hi: 'हिन्दी', he: 'עברית', da: 'Dansk', el: 'Ελληνικά', fi: 'Suomi', ms: 'Melayu', no: 'Norsk', pl: 'Polski', sv: 'Svenska', sw: 'Kiswahili', tr: 'Türkçe' };
    const SIZED = { qwen: ['0.6B', '1.7B'], tada: ['1B', '3B'] };
    const BASE = '/api/voice-studio/';
    const flags = { voicebox: false, catalog: false, translate: false, write: false, power: false, fullStudio: false };
    const call = async (path, body, raw) => {
      const init = { credentials: 'same-origin', cache: 'no-store' };
      if (raw) Object.assign(init, { method: 'POST', headers: { 'content-type': raw.type || 'application/octet-stream', 'x-harness': '1' }, body: raw });
      else if (body) Object.assign(init, { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) });
      const response = await fetch(BASE + path, init);
      const value = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(value.error ?? `Request failed (${response.status})`), { off: value.off === true });
      return value;
    };
    const ago = (iso) => { const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000); if (s < 60) return 'just now'; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`; return new Date(iso).toLocaleDateString(); };
    const secs = (d) => (d ? `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}` : '');
    const voiceKind = (v) => (v.type === 'preset' ? 'preset' : v.type === 'designed' ? 'designed' : `${v.samples} sample${v.samples === 1 ? '' : 's'}`);

    // Browser recordings are webm/opus (mp4 on Safari), which Voicebox cannot open: every
    // recording, and any upload Voicebox may not read, becomes a 16-bit mono WAV here.
    const isWav = (b) => /^audio\/(x-)?wav/.test(b?.type ?? '') || /\.wav$/i.test(b?.name ?? '');
    async function toWav(blob, name = 'recording.wav') {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      try {
        const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
        const n = buf.length, rate = buf.sampleRate, chans = buf.numberOfChannels;
        const mono = new Float32Array(n);
        for (let c = 0; c < chans; c += 1) { const d = buf.getChannelData(c); for (let i = 0; i < n; i += 1) mono[i] += d[i] / chans; }
        const out = new DataView(new ArrayBuffer(44 + n * 2));
        const str = (o, t) => { for (let i = 0; i < t.length; i += 1) out.setUint8(o + i, t.charCodeAt(i)); };
        str(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
        out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
        out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
        str(36, 'data'); out.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i += 1) { const v = Math.max(-1, Math.min(1, mono[i])); out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
        return new File([out.buffer], name, { type: 'audio/wav' });
      } finally { ctx.close?.(); }
    }
    // A file the browser cannot decode is sent as it is: the server then says what it can read.
    const asWav = async (b) => (!b || isWav(b) ? b : toWav(b, `${(b.name ?? 'recording').replace(/\.[^.]+$/, '') || 'recording'}.wav`).catch(() => b));

    // Texts to read aloud, 10 to 20 seconds: a recorded voice sample (CloneDialog) and the
    // reference a catalog voice speaks (CatalogDialog). Same texts as the native apps.
    const SCRIPTS = {
      fr: "Ce matin, je marche au bord de la rivière. Le soleil se lève et les oiseaux chantent dans les arbres. Je fais une pause près du pont pour écouter le bruit de l'eau. Tout est calme, et je prends le temps de profiter de ce moment.",
      en: 'This morning I walk along the river. The sun is rising and the birds are singing in the trees. I stop for a moment near the bridge to listen to the water. Everything is calm, and I take the time to enjoy it.',
      de: 'Heute Morgen gehe ich am Fluss entlang. Die Sonne geht auf und die Vögel singen in den Bäumen. Ich bleibe kurz an der Brücke stehen und höre dem Wasser zu. Alles ist ruhig, und ich nehme mir Zeit, diesen Moment zu genießen.',
      es: 'Esta mañana camino a lo largo del río. El sol sale y los pájaros cantan en los árboles. Me detengo un momento cerca del puente para escuchar el agua. Todo está tranquilo, y me tomo el tiempo de disfrutarlo.',
      it: "Questa mattina cammino lungo il fiume. Il sole sorge e gli uccelli cantano tra gli alberi. Mi fermo un momento vicino al ponte per ascoltare l'acqua. Tutto è calmo, e mi prendo il tempo di godermelo.",
      pt: 'Esta manhã caminho ao longo do rio. O sol nasce e os pássaros cantam nas árvores. Paro um momento perto da ponte para ouvir a água. Está tudo calmo, e tiro um tempo para aproveitar este momento.',
    };
    // What Parakeet heard against the text read: the script's words found in order (longest
    // common subsequence) over the longer of the two, accents, case and punctuation ignored.
    // 85 % or more: the script itself, spelled right, goes with the sample.
    const words = (t) => (t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    function textCheck(script, heard) {
      const a = words(script), b = words(heard);
      if (!a.length || !b.length) return { score: 0, missing: a.slice(0, 5), matches: false };
      const t = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
      for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) t[i][j] = a[i - 1] === b[j - 1] ? t[i - 1][j - 1] + 1 : Math.max(t[i - 1][j], t[i][j - 1]);
      const missing = [];
      for (let i = a.length, j = b.length; i > 0;) {
        if (j > 0 && a[i - 1] === b[j - 1]) { i -= 1; j -= 1; } else if (j > 0 && t[i][j - 1] >= t[i - 1][j]) j -= 1; else { missing.unshift(a[i - 1]); i -= 1; }
      }
      const score = t[a.length][b.length] / Math.max(a.length, b.length);
      return { score, missing: missing.slice(0, 5), matches: score >= 0.85 };
    }

    function Recorder({ onBlob }) {
      const [rec, setRec] = useState(null);
      const [seconds, setSeconds] = useState(0);
      const timer = useRef(null);
      const live = useRef({ mounted: true, recorder: null, stream: null });
      const release = () => { const l = live.current; clearInterval(timer.current); l.stream?.getTracks().forEach((t) => t.stop()); l.stream = null; l.recorder = null; };
      const start = async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!live.current.mounted) { stream.getTracks().forEach((t) => t.stop()); return; }
        const chunks = [];
        const r = new MediaRecorder(stream);
        live.current.recorder = r; live.current.stream = stream;
        r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        r.onstop = () => { release(); if (live.current.mounted) onBlob(new Blob(chunks, { type: r.mimeType || 'audio/webm' })); };
        r.start(); setRec(r); setSeconds(0); timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      };
      const stop = () => { rec?.stop(); setRec(null); };
      useEffect(() => { live.current.mounted = true; return () => { live.current.mounted = false; const r = live.current.recorder; if (r && r.state !== 'inactive') { try { r.stop(); } catch {} } release(); }; }, []);
      return rec ? h('button', { type: 'button', onClick: stop }, `■ Stop (${seconds} s)`) : h('button', { type: 'button', onClick: () => start().catch((e) => window.alert(e.message)) }, '● Record');
    }

    function CloneDialog({ languages, onClose, onDone }) {
      const [mode, setMode] = useState('cloned');
      const [form, setForm] = useState({ name: '', language: 'fr', description: '', presetEngine: 'kokoro', presetVoice: '', designPrompt: '', defaultEngine: 'qwen' });
      const [audio, setAudio] = useState(null);
      const [words, setWords] = useState('');
      // Read the text shown (its words are checked against what Parakeet heard), or own words.
      const [useScript, setUseScript] = useState(true);
      const [heard, setHeard] = useState(null);
      const [presets, setPresets] = useState([]);
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      // The newest pick wins: a slow conversion of an earlier file or recording is dropped.
      const pick = useRef(0);
      // A voice whose sample was refused and which could not be removed: the next try reuses it.
      const kept = useRef(null);
      const choose = async (b) => {
        const n = ++pick.current;
        setAudio(null); setWords(''); setHeard(null); setBusy('Converting the sample…'); setError('');
        const wav = await asWav(b);
        if (n !== pick.current) return;
        setAudio(wav); setBusy('');
        // Parakeet (on the Sparks) starts as soon as the sample is ready: the text is checked before cloning.
        transcribe(wav, n);
      };
      const script = SCRIPTS[form.language] ?? null;
      const reading = useScript && !!script;
      const check = reading && heard != null ? textCheck(script, heard) : null;
      // The words sent with the sample follow the check, until the person edits them.
      const settle = (h, lang = form.language, read = useScript) => {
        const s = read ? SCRIPTS[lang] : null;
        setWords(s && textCheck(s, h).matches ? s : h);
      };
      const set = (k) => (e) => { setForm({ ...form, [k]: e.target.value }); if (k === 'language' && heard != null) settle(heard, e.target.value); };
      useEffect(() => { if (mode !== 'preset') return; call(`presets?engine=${form.presetEngine}`).then((v) => setPresets(v.voices ?? v ?? [])).catch(() => setPresets([])); }, [mode, form.presetEngine]);
      const transcribe = async (sample = audio, n = pick.current) => {
        if (!sample) return;
        setBusy('Transcribing with Parakeet on the Sparks…'); setError('');
        try {
          const text = ((await call(`transcribe?language=${form.language}`, null, sample)).text ?? '').trim();
          if (n !== pick.current) return;
          setHeard(text); settle(text);
        } catch (e) { if (n === pick.current) setError(e.message); } finally { if (n === pick.current) setBusy(''); }
      };
      const save = async () => {
        setBusy('Saving…'); setError('');
        try {
          const reuse = mode === 'cloned' && kept.current?.name === form.name ? kept.current.id : null;
          const id = reuse ?? (await call('act', { action: 'voice.create', voiceType: mode, ...form })).voice.id;
          if (mode === 'cloned') {
            // A cloned voice without its sample is no voice: if the sample is refused, the
            // voice just made goes too, so nothing is left behind and a retry starts clean.
            try {
              const sample = await asWav(audio);
              await call(`sample?voice=${id}&text=${encodeURIComponent(words)}&name=${encodeURIComponent(sample.name ?? '')}`, null, sample);
              kept.current = null;
            } catch (e) {
              const gone = await call('act', { action: 'voice.delete', voice: id }).then(() => true, () => false);
              kept.current = gone ? null : { id, name: form.name };
              throw new Error(gone
                ? `The sample was not saved, so the voice was not kept: ${e.message}`
                : `The sample was not saved (${e.message}), and the empty voice "${form.name}" could not be removed. Clone voice again to retry with it, or delete it from the list.`);
            }
          }
          onDone(id);
        } catch (e) { setError(e.message); setBusy(''); }
      };
      const ready = form.name.trim() && (mode === 'cloned' ? audio && words.trim() : mode === 'preset' ? form.presetVoice : form.designPrompt.trim());
      return h('div', { className: 'vvs-dialog', role: 'dialog', 'aria-label': 'New voice', onClick: (e) => e.target === e.currentTarget && onClose() },
        h('div', { className: 'vvs-card' },
          h('div', { className: 'vvs-row' }, h('strong', { style: { fontSize: 17 } }, 'New voice'), h('button', { onClick: onClose }, 'Close')),
          h('div', { className: 'vvs-tabs' }, [['cloned', 'Clone from audio'], ['preset', 'Preset voice'], ['designed', 'Describe a voice']].map(([k, label]) => h('button', { key: k, className: mode === k ? 'on' : '', onClick: () => setMode(k) }, label))),
          h('label', null, 'Name', h('input', { value: form.name, maxLength: 100, onChange: set('name'), placeholder: 'e.g. Charles-Henri' })),
          h('label', null, 'Language', h('select', { value: form.language, onChange: set('language') }, languages.map((l) => h('option', { key: l, value: l }, LANG[l] ?? l)))),
          mode === 'cloned' && h(React.Fragment, null,
            h('p', null, 'A clear sample of 5 to 30 seconds (10 to 20 is best), one speaker, no music. Add more samples later for a closer voice.'),
            script && h('label', { className: 'vvs-check' }, h('input', { type: 'checkbox', checked: useScript, onChange: (e) => { setUseScript(e.target.checked); if (heard != null) settle(heard, form.language, e.target.checked); } }), 'Read this text aloud'),
            reading && h('div', { className: 'vvs-card vvs-script', 'data-test': 'script' }, script),
            h('div', { className: 'vvs-row' }, h('input', { type: 'file', accept: 'audio/*', onChange: (e) => { const f = e.target.files?.[0]; if (f) choose(f); } }), h(Recorder, { onBlob: choose })),
            audio && h('audio', { controls: true, src: URL.createObjectURL(audio), style: { width: '100%', marginTop: 8 } }),
            check && (check.matches
              ? h('p', { className: 'vvs-ok', 'data-test': 'match' }, `✓ Parakeet heard the text (${Math.round(check.score * 100)} % match). The text you read goes with the sample.`)
              : h('div', { 'data-test': 'mismatch' }, h('p', { className: 'vvs-warn' }, `Parakeet heard something else (${Math.round(check.score * 100)} % match).${check.missing.length ? ` Not heard: ${check.missing.join(', ')}.` : ''}`), h('p', null, 'Record again, or make the words below exactly what you said.'))),
            heard != null && h('small', { style: { display: 'block' }, 'data-test': 'heard' }, `Parakeet heard: ${heard || 'nothing'}`),
            h('label', null, h('span', { className: 'vvs-row' }, h('span', { style: { flex: 1 } }, 'The exact words spoken in the sample'), h('button', { type: 'button', disabled: !audio || !!busy, onClick: () => transcribe() }, heard == null ? 'Transcribe' : 'Transcribe again')), h('textarea', { value: words, maxLength: 1000, onChange: (e) => setWords(e.target.value), style: { minHeight: 70 } })),
            h('label', null, 'Engine for this voice', h('select', { value: form.defaultEngine, onChange: set('defaultEngine') }, ['qwen', 'chatterbox', 'chatterbox_turbo', 'luxtts', 'tada', 'omnivoice'].map((e) => h('option', { key: e, value: e }, ENGINE_LABEL[e]))))),
          mode === 'preset' && h(React.Fragment, null,
            h('label', null, 'Engine', h('select', { value: form.presetEngine, onChange: (e) => setForm({ ...form, presetEngine: e.target.value, presetVoice: '' }) }, h('option', { value: 'kokoro' }, 'Kokoro (fast on CPU)'), h('option', { value: 'qwen_custom_voice' }, 'Qwen CustomVoice'))),
            h('label', null, 'Voice', h('select', { value: form.presetVoice, onChange: set('presetVoice') }, h('option', { value: '' }, 'Choose a voice'), presets.map((p) => h('option', { key: p.voice_id ?? p.id, value: p.voice_id ?? p.id }, `${p.name ?? p.voice_id ?? p.id}${p.language ? ` · ${p.language}` : ''}${p.gender ? ` · ${p.gender}` : ''}`))))),
          mode === 'designed' && h('label', null, 'Describe the voice', h('textarea', { value: form.designPrompt, maxLength: 2000, onChange: set('designPrompt'), placeholder: 'A warm, mid-pitched radio host, calm and slightly amused' })),
          h('label', null, 'Note (optional)', h('input', { value: form.description, maxLength: 500, onChange: set('description') })),
          error && h('p', { className: 'vvs-err', role: 'alert' }, error),
          h('div', { className: 'vvs-row', style: { justifyContent: 'flex-end', marginTop: 8 } }, busy && h('small', null, busy), h('button', { className: 'vvs-p', disabled: !ready || !!busy, onClick: save }, mode === 'cloned' ? 'Clone voice' : 'Create voice'))));
    }

    // Voicebox runs one generation at a time and marks the waiting ones 'generating' too:
    // the oldest is the one running, the others wait their turn.
    const IN_PROGRESS = new Set(['generating', 'loading_model', 'pending']);
    const progressLabel = (g, all) => {
      const ahead = (all ?? []).filter((o) => o.id !== g.id && IN_PROGRESS.has(o.status) && o.createdAt < g.createdAt).length;
      if (ahead) return `Waiting, ${ahead} ahead of it…`;
      if (g.status === 'loading_model') return 'Loading the model…';
      const mins = Math.floor(Math.max(0, Date.now() - new Date(g.createdAt).getTime()) / 60000);
      return `Generating${mins ? `, ${mins} min so far` : ''}…`;
    };

    function Models({ models, act, busy }) {
      const shown = models.filter((m) => !/^(qwen-llm|qwen3-?[0-9.]+b-llm)/i.test(m.name));
      return h('section', { className: 'vvs-card', style: { marginTop: 14 } },
        h('strong', null, 'Models'), h('p', null, 'Downloaded on the Voicebox server on first use; a generation downloads its model when missing.'),
        shown.map((m) => h('div', { className: 'vvs-model', key: m.name }, h('strong', null, m.label), h('small', null, m.sizeMb ? `${Math.round(m.sizeMb)} MB` : ''), m.downloading ? h('small', null, 'downloading…') : m.downloaded ? h(React.Fragment, null, h('span', { className: 'vvs-tag' }, m.loaded ? 'loaded' : 'ready'), h('button', { disabled: busy, onClick: () => window.confirm(`Delete ${m.label} from the Voicebox server?`) && act({ action: 'model.delete', model: m.name }) }, 'Delete')) : h('button', { disabled: busy, onClick: () => act({ action: 'model.download', model: m.name }) }, 'Download'))));
    }

    // The voice service is off (Voicebox does not answer): what Start does, then its progress, as
    // the Studio's Start studio. Start sends the Spark Console recipe behind /api/voice-studio/power.
    const elapsed = (t) => { const s = Math.max(0, Math.round(Date.now() / 1000 - t)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`; };
    function usePower(active, onReady) {
      const [power, setPower] = useState(null);
      const [error, setError] = useState('');
      // Only the newest read counts: a poll sent before Start must not bring the Start button back.
      const seq = useRef(0);
      const read = useCallback(() => { const n = ++seq.current; return call('power').then((v) => { if (n === seq.current) { setPower(v); setError(''); } return v; }).catch((e) => { if (n === seq.current) setError(e.message); return null; }); }, []);
      useEffect(() => {
        if (!active || !flags.power) return undefined;
        let stop = false;
        const tick = async () => { const v = await read(); if (!stop && v?.voicebox === 'ready') onReady(); };
        tick();
        const t = setInterval(() => { if (!document.hidden) tick(); }, 4000);
        return () => { stop = true; clearInterval(t); };
      }, [active, read, onReady]);
      return { power, error, setError, read };
    }
    function PowerCard({ onReady }) {
      const { power, error, setError, read } = usePower(true, onReady);
      const [sending, setSending] = useState(false);
      const [, tick] = useState(0);
      useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
      const [sent, setSent] = useState(0);
      const job = power?.job ?? null;
      // Just sent: shown as starting until the console's job shows, so no second Start goes out.
      const settled = job && job.started && job.started * 1000 >= sent - 5000 && job.state !== 'running';
      const running = job?.state === 'running' || (sent > 0 && Date.now() - sent < 30_000 && !settled);
      const recent = job && !running && job.finished && Date.now() / 1000 - job.finished < 15 * 60;
      const start = async () => {
        setSending(true); setError('');
        try { await call('power', { action: 'start' }); setSent(Date.now()); await read(); } catch (e) { setError(e.message); } finally { setSending(false); }
      };
      const node = power?.recipe?.node || 'its Spark';
      const llm = power?.llm?.label && power.llm.node === power?.recipe?.node ? power.llm.label : '';
      const recipeLabel = power?.recipe?.label ?? '';
      const label = /\bwith (.+?),/.exec(recipeLabel)?.[1] ?? recipeLabel.replace(/^Voice:\s*/, '');
      if (!flags.power) {
        return h('div', { className: 'vvs-card vvs-power', 'data-testid': 'voice-off' }, h('div', null,
          h('h3', null, 'The voice service is off'),
          h('p', null, `Voicebox on ${node} is not running, so voices cannot be listed or spoken. Start the Voice recipe on the Spark Console (Recipes), then come back: this page opens by itself.`)));
      }
      return h('div', { className: 'vvs-card vvs-power', 'data-testid': 'voice-off' },
        h('div', null,
          h('h3', null, running ? 'Starting the voice service' : 'The voice service is off'),
          running
            ? h(React.Fragment, null,
              h('p', null, `${job?.state === 'running' ? job.detail || 'Starting' : 'Starting'}${job?.state === 'running' && job.started ? ` · ${elapsed(job.started)}` : ''}`),
              h('div', { className: 'vvs-bar' }, job?.state === 'running' && job.progress != null ? h('b', { style: { width: `${Math.round(job.progress * 100)}%` } }) : h('i')),
              h('p', { className: 'vvs-muted', style: { marginTop: 8 } }, power?.voicebox === 'ready' ? 'Voicebox answers: opening the page.' : 'This page opens by itself when Voicebox answers, usually within a few minutes.'))
            : h(React.Fragment, null,
              h('p', null, `Voicebox on ${node} is not running (a model switch on the Sparks stops it), so voices cannot be listed or spoken. Start does this:`),
              h('ol', null,
                h('li', null, `Starts Voicebox on ${node} and Parakeet (speech to text), unless they already run.`),
                h('li', null, llm ? `Stops ${llm} on ${node} (and on every Spark it spans).` : `Stops the model that serves on ${node}, if any (and on every Spark it spans).`),
                h('li', null, `Loads ${label || 'a text model'} on ${node} as route spark, for Translate and Write it for me.`)),
              recent && job.state === 'failed' ? h('p', { className: 'vvs-err' }, `The last start failed: ${job.detail}`) : null,
              power?.busy ? h('p', { className: 'vvs-warn' }, `${power.busy.title} is running on the Sparks: Start waits for it to finish.`) : null,
              power && !power.recipe?.available ? h('p', { className: 'vvs-err' }, `The recipe ${power.recipe?.id ?? ''} cannot start: ${power.recipe?.missing?.length ? `missing ${power.recipe.missing.join(', ')}` : 'it is not on the Spark Console'}.`) : null),
          error ? h('p', { className: 'vvs-err', role: 'alert' }, error) : null),
        running ? null : h('button', { type: 'button', className: 'vvs-p', 'data-testid': 'voice-start', disabled: sending || !power?.canStart || Boolean(power?.busy), onClick: start }, sending ? 'Starting…' : 'Start voice service'));
    }

    function Page({ tabs }) {
      const [state, setState] = useState(null);
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      const [voiceId, setVoiceId] = useState('');
      const [say, setSay] = useState('');
      const [opts, setOpts] = useState({ language: '', engine: '', modelSize: '0.6B', instruct: '' });
      const [dialog, setDialog] = useState(false);
      const [finding, setFinding] = useState(false);
      const [showModels, setShowModels] = useState(false);
      const [samples, setSamples] = useState(null);
      const [off, setOff] = useState(false);
      const load = useCallback(() => call('state').then((v) => { setState(v); setError(''); setOff(false); }).catch((e) => { if (e.off) { setOff(true); setError(''); } else setError(e.message); }), []);
      const queue = useQueue(load);
      const pending = state?.generations?.some((g) => g.status === 'generating' || g.status === 'loading_model' || g.status === 'pending');
      useEffect(() => { load(); }, [load]);
      useEffect(() => { const t = setInterval(() => { if (!document.hidden && (pending || showModels)) load(); }, 2500); return () => clearInterval(t); }, [pending, showModels, load]);
      // Idle pages still pick up audio made elsewhere (voice_generate, Full studio, other admins).
      useEffect(() => { const t = setInterval(() => { if (!document.hidden && !pending && !showModels) load(); }, 15000); const v = () => { if (!document.hidden) load(); }; document.addEventListener('visibilitychange', v); return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); }; }, [pending, showModels, load]);
      const voices = state?.voices ?? [];
      const voice = voices.find((v) => v.id === voiceId) ?? voices[0];
      useEffect(() => { setSamples(null); }, [voice?.id]);
      const act = async (body) => { setBusy(true); setError(''); try { const r = await call('act', body); await load(); return r; } catch (e) { if (e.off) setOff(true); else setError(e.message); return null; } finally { setBusy(false); } };
      const engine = opts.engine || voice?.engine || 'qwen';
      const size = SIZED[engine] ? (SIZED[engine].includes(opts.modelSize) ? opts.modelSize : SIZED[engine][0]) : undefined;
      // Only the languages the chosen engine speaks (TADA 1B is English only).
      const langs = state?.engineLanguages?.[engine === 'tada' && size === '1B' ? 'tada:1B' : engine] ?? state?.languages ?? [];
      const wanted = opts.language || voice?.language;
      const lang = langs.includes(wanted) ? wanted : langs.includes('en') ? 'en' : langs[0];
      const tr = useTranslator(say, lang, LANG);
      const wr = useWriter({ say, lang, voiceName: voice?.name, onText: (t) => { setSay(t); if (tr.active) tr.accept(t, lang); } });
      const generate = () => tr.stale ? tr.run() : act({ action: 'generate', voice: voice.id, text: tr.text, language: lang, engine: opts.engine || undefined, modelSize: SIZED[engine] ? (SIZED[engine].includes(opts.modelSize) ? opts.modelSize : SIZED[engine][0]) : undefined, instruct: engine.startsWith('qwen') ? opts.instruct : undefined });
      return h('main', { className: 'vvs', 'data-testid': 'voice-studio-page' }, h('style', null, css),
        h('header', null, h('div', null, h('h1', null, 'Voice'), tabs, h('p', null, `Clone a voice from a short sample${flags.catalog ? ' or from the voice catalog' : ''} and speak any text in it. Voicebox, ${state?.device ?? 'GPU'}.`)),
          flags.fullStudio && h('a', { href: '/__voicebox/', target: '_blank', rel: 'noopener', title: 'Voicebox\'s own studio: stories, effects, captures, settings' }, h('button', { type: 'button' }, 'Full studio ↗')), !off && h('button', { onClick: () => setShowModels(!showModels) }, 'Models'), !off && flags.catalog && h('button', { onClick: () => setFinding(true) }, 'Find a voice'), !off && h('button', { className: 'vvs-p', onClick: () => setDialog(true) }, '+ New voice')),
        error && h('p', { className: 'vvs-err', role: 'alert' }, error),
        off ? h(PowerCard, { onReady: load }) : null,
        showModels && state && !off && h(Models, { models: state.models, act, busy }),
        off ? null : !state ? h('p', null, error ? '' : 'Loading…') : h('div', { className: 'vvs-grid' },
          h('section', null, h('h2', null, `Voices · ${voices.length}`),
            voices.length === 0 && h('div', { className: 'vvs-card' }, h('p', null, flags.catalog ? 'No voice yet. Clone yours from a recording, find one in the catalog, or start from a preset voice.' : 'No voice yet. Clone yours from a recording, or start from a preset voice.')),
            voices.map((v, i) => h('button', { key: v.id, className: `vvs-card vvs-voice${voice?.id === v.id ? ' on' : ''}`, onClick: () => setVoiceId(v.id) },
              h('div', { className: 'vvs-row' }, h('span', { className: 'vvs-av', style: { background: COLORS[i % COLORS.length] } }, v.name.slice(0, 1).toUpperCase()), h('strong', null, v.name), h('span', { className: 'vvs-tag' }, `${v.language} · ${voiceKind(v)}`)),
              h('small', null, [v.engine && ENGINE_LABEL[v.engine], v.license && `License: ${LICENSE_LABEL[v.license] ?? v.license}`, v.license && v.licenseReference, v.description].filter(Boolean).join(' · ') || ' '))),
            h(Queue, { queue })),
          h('section', null,
            voice ? h('div', { className: 'vvs-card' },
              h('div', { className: 'vvs-row', style: { marginBottom: 10 } }, h('strong', null, `Speak as ${voice.name}`),
                h('select', { 'aria-label': 'Language', value: lang, onChange: (e) => setOpts({ ...opts, language: e.target.value }) }, langs.map((l) => h('option', { key: l, value: l }, LANG[l] ?? l))),
                h('select', { 'aria-label': 'Engine', value: engine, onChange: (e) => setOpts({ ...opts, engine: e.target.value }) }, state.engines.map((e) => h('option', { key: e, value: e }, ENGINE_LABEL[e] ?? e))),
                SIZED[engine] && h('select', { 'aria-label': 'Model size', value: SIZED[engine].includes(opts.modelSize) ? opts.modelSize : SIZED[engine][0], onChange: (e) => setOpts({ ...opts, modelSize: e.target.value }) }, SIZED[engine].map((s) => h('option', { key: s, value: s }, s)))),
              h('textarea', { 'aria-label': 'Text to speak', value: say, maxLength: 50000, placeholder: tr.active ? 'Type in French or English' : `Type what ${voice.name} should say`, onChange: (e) => setSay(e.target.value) }),
              wr.panel,
              tr.panel,
              engine.startsWith('qwen') && h('input', { 'aria-label': 'Delivery', value: opts.instruct, maxLength: 500, placeholder: 'Delivery (optional): slowly, warm, whispering…', onChange: (e) => setOpts({ ...opts, instruct: e.target.value }), style: { width: '100%', marginTop: 8 } }),
              h('div', { className: 'vvs-row', style: { marginTop: 10 } }, h('small', { style: { flex: 1 } }, say ? `${say.length} characters · about ${Math.max(1, Math.round(say.length / 15))} s of audio` : 'Long text is split at sentences and crossfaded.'),
                h('button', { disabled: busy, onClick: async () => { if (samples) { setSamples(null); return; } const r = await act({ action: 'voice.samples', voice: voice.id }); if (r) setSamples(r.samples); } }, samples ? 'Hide samples' : 'Samples'),
                h('button', { disabled: busy, onClick: () => window.confirm(`Delete the voice ${voice.name} and its samples?`) && act({ action: 'voice.delete', voice: voice.id }).then(() => setVoiceId('')) }, 'Delete voice'),
                h('button', { className: 'vvs-p', disabled: busy || tr.busy || wr.busy || !say.trim() || (!tr.stale && !tr.text.trim()), onClick: generate }, tr.stale ? `Translate to ${LANG[lang] ?? lang}` : 'Generate')),
              samples && h('div', { style: { marginTop: 10 } }, samples.length === 0 && h('small', null, 'No samples (preset or designed voice).'), samples.map((s) => h('div', { key: s.id, className: 'vvs-gen' }, h('div', null, h('small', { className: 'vvs-txt', title: s.text }, s.text)), h('audio', { controls: true, preload: 'none', src: `${BASE}sample-audio?id=${s.id}` }), h('button', { disabled: busy || samples.length < 2, onClick: () => act({ action: 'sample.delete', sample: s.id }).then(() => setSamples(samples.filter((x) => x.id !== s.id))) }, 'Remove'))))) : null,
            h('h2', null, 'History'),
            (state.generations ?? []).length === 0 && h('small', null, 'Nothing generated yet.'),
            (state.generations ?? []).map((g) => h('div', { key: g.id, className: 'vvs-card vvs-gen' },
              h('div', null, h('strong', null, g.voice ?? 'Voice'), ' ', h('small', null, [g.language, ENGINE_LABEL[g.engine] ?? g.engine, g.modelSize, secs(g.duration)].filter(Boolean).join(' · ')), h('div', { className: 'vvs-txt vvs-muted', title: g.text }, g.text)),
              g.status === 'completed' ? h(React.Fragment, null, h('audio', { controls: true, preload: 'none', src: `${BASE}audio?id=${g.id}` }), h('a', { href: `${BASE}audio?id=${g.id}`, download: `${(g.voice ?? 'voice').replace(/\W+/g, '-')}-${g.id.slice(0, 8)}.wav` }, h('button', null, 'Download')))
                : g.status === 'failed' || g.status === 'cancelled' ? h(React.Fragment, null, h('small', { className: 'vvs-err', style: { flex: 1 } }, `${g.status}${g.error ? `: ${g.error}` : ''}`), h('button', { disabled: busy, onClick: () => act({ action: 'generation.retry', generation: g.id }) }, 'Retry'))
                : h(React.Fragment, null, h('div', { style: { flex: 1, minWidth: 160 } }, h('small', null, progressLabel(g, state.generations)), h('div', { className: 'vvs-bar' }, h('i'))), h('button', { disabled: busy, onClick: () => act({ action: 'generation.cancel', generation: g.id }) }, 'Cancel')),
              h('small', null, ago(g.createdAt)),
              g.status !== 'generating' && h('button', { disabled: busy, title: 'Delete', onClick: () => act({ action: 'generation.delete', generation: g.id }) }, '✕'))))),
        finding && state && h(CatalogDialog, { languages: state.languages, onClose: () => setFinding(false), onQueued: () => { setFinding(false); queue.load(); } }),
        dialog && state && h(CloneDialog, { languages: state.languages, onClose: () => setDialog(false), onDone: (id) => { setDialog(false); setVoiceId(id); load(); } }));
    }

    // Translation (translate.js): the person writes in French or English, the Sparks' LLM puts it in
    // the spoken language, and the translation shows in an editable box before anything is spoken.
    const store = { get: (k, d) => { try { return window.localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { window.localStorage.setItem(k, v); } catch {} } };
    const FROM = [['auto', 'Auto (French or English)'], ['fr', 'Français'], ['en', 'English']];
    function useTranslator(say, to, names) {
      const [on, setOn] = useState(() => flags.translate && store.get('vvs.translate', '0') === '1');
      const [from, setFrom] = useState(() => store.get('vvs.from', 'auto'));
      const [out, setOut] = useState(null); // { text, source, from, to }
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const active = flags.translate && on;
      const stale = active && (!out || out.source !== say.trim() || out.to !== to || out.from !== from);
      const run = async () => {
        setBusy(true); setError('');
        try { const r = await call('translate', { text: say, from, to }); setOut({ text: r.text, source: say.trim(), from, to }); }
        catch (e) { setError(e.message); } finally { setBusy(false); }
      };
      const name = names[to] ?? to;
      const panel = !flags.translate ? null : h('div', { className: 'vvs-tr', 'data-testid': 'voice-translate' },
        h('div', { className: 'vvs-row' },
          h('label', { className: 'vvs-check' }, h('input', { type: 'checkbox', checked: on, onChange: (e) => { setOn(e.target.checked); store.set('vvs.translate', e.target.checked ? '1' : '0'); } }), `Translate to ${name} before speaking`),
          on && h('select', { 'aria-label': 'I write in', value: from, onChange: (e) => { setFrom(e.target.value); store.set('vvs.from', e.target.value); setOut(null); } }, FROM.map(([v, l]) => h('option', { key: v, value: v }, `I write in: ${l}`))),
          on && h('button', { type: 'button', disabled: busy || !say.trim(), onClick: run }, busy ? 'Translating on the Sparks…' : out ? 'Translate again' : 'Translate')),
        error && h('small', { className: 'vvs-err', role: 'alert' }, error),
        active && out && h('label', null, h('span', { className: 'vvs-row' }, h('span', { style: { flex: 1 } }, `${name} text that will be spoken`), stale && h('small', { className: 'vvs-warn' }, out.to !== to ? `Language changed: translate again` : 'Your text changed: translate again')),
          h('textarea', { 'aria-label': 'Translated text', value: out.text, maxLength: 20000, style: { minHeight: 90 }, onChange: (e) => setOut({ ...out, text: e.target.value }) })));
      // What Generate speaks, and whether it must translate first.
      // A text the writer made in the spoken language: already what will be spoken, nothing to translate.
      const accept = (t, lang) => setOut({ text: t, source: t.trim(), from, to: lang });
      return { panel, active, stale, busy, run, accept, text: active ? (out?.text ?? '') : say };
    }
    // The text writer (write.js): a few words on what the voice should say, and the Sparks' LLM
    // writes it in the spoken language, at the length asked, into the Text to speak box. With a
    // text already there it can also rewrite it ("more formal", "shorter").
    const LENGTH_OPTIONS = [['short', 'Short (about 15 s)'], ['medium', 'Medium (about 45 s)'], ['long', 'Long (about 2 min)']];
    function useWriter({ say, lang, voiceName, onText }) {
      const [open, setOpen] = useState(false);
      const [prompt, setPrompt] = useState('');
      const [length, setLength] = useState(() => store.get('vvs.length', 'short'));
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const run = async (rewrite) => {
        setBusy(true); setError('');
        try { const r = await call('write', { prompt, language: lang, length, voice: voiceName, ...(rewrite ? { text: say } : {}) }); onText(r.text); }
        catch (e) { setError(e.message); } finally { setBusy(false); }
      };
      const name = LANG[lang] ?? lang;
      const panel = !flags.write ? null : h('div', { className: 'vvs-tr', 'data-testid': 'voice-write' },
        !open ? h('button', { type: 'button', onClick: () => setOpen(true) }, '✨ Write it for me')
          : h(React.Fragment, null,
            h('label', null, `What should ${voiceName ?? 'the voice'} say? The Sparks write it in ${name}.`,
              h('input', { 'aria-label': 'What the text is about', value: prompt, maxLength: 2000, placeholder: 'A warm welcome for my podcast about wine, mention the first guest', onChange: (e) => setPrompt(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && prompt.trim() && !busy) run(false); }, style: { width: '100%' } })),
            h('div', { className: 'vvs-row' },
              h('select', { 'aria-label': 'Length', value: length, onChange: (e) => { setLength(e.target.value); store.set('vvs.length', e.target.value); } }, LENGTH_OPTIONS.map(([v, l]) => h('option', { key: v, value: v }, l))),
              h('button', { type: 'button', className: 'vvs-p', disabled: busy || !prompt.trim(), onClick: () => run(false) }, busy ? 'Writing on the Sparks…' : say.trim() ? 'Write a new text' : 'Write'),
              say.trim() && h('button', { type: 'button', disabled: busy || !prompt.trim(), title: 'Rewrite the text above along what you asked', onClick: () => run(true) }, 'Rewrite my text'),
              h('button', { type: 'button', disabled: busy, onClick: () => { setOpen(false); setError(''); } }, 'Close')),
            error && h('small', { className: 'vvs-err', role: 'alert' }, error)));
      return { panel, busy };
    }
    // The voice catalog (catalog.js): search by words or by an exact voice ID, hear the
    // catalog's own preview, then create the voice in Voicebox through the Voicebox MCP's
    // queue. Creating spends catalog credits: an explicit license choice and a confirmation first.
    const LICENSES = [['unknown', 'Unknown'], ['CC0-1.0', 'CC0 1.0'], ['CC-BY-4.0', 'CC BY 4.0'], ['CC-BY-SA-4.0', 'CC BY-SA 4.0'], ['explicit-permission', 'Explicit permission'], ['other', 'Other']];
    const LICENSE_LABEL = Object.fromEntries(LICENSES);
    const VOICE_ID = /^[A-Za-z0-9]{20}$/;
    const labelsOf = (v) => Object.entries(v.labels ?? {}).filter(([k]) => !/^(descriptive|description)$/.test(k)).map(([, x]) => x.replace(/_/g, ' '));

    function CatalogDialog({ languages, onClose, onQueued }) {
      const [q, setQ] = useState('');
      const [result, setResult] = useState(null);
      const [picked, setPicked] = useState(null);
      const [form, setForm] = useState({ name: '', language: 'fr', text: SCRIPTS.fr, edited: false, license: '', reference: '', confirm: false });
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      const search = async (e) => {
        e?.preventDefault?.();
        const query = q.trim();
        if (!query) return;
        setBusy('Searching the catalog…'); setError(''); setPicked(null);
        try { setResult({ ...(await call(`catalog/search?${new URLSearchParams({ q: query, limit: '10' })}`)), query }); } catch (err) { setError(err.message); setResult(null); } finally { setBusy(''); }
      };
      const choose = (v) => {
        const language = v.languages?.find((l) => languages.includes(l)) ?? (languages.includes('fr') ? 'fr' : languages[0]);
        setPicked(v); setError('');
        setForm({ name: v.name.slice(0, 80), language, text: SCRIPTS[language] ?? '', edited: false, license: '', reference: '', confirm: false });
      };
      const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
      const setLanguage = (e) => { const language = e.target.value; setForm({ ...form, language, text: form.edited ? form.text : SCRIPTS[language] ?? '' }); };
      const text = form.text.trim();
      const needsReference = form.license && form.license !== 'unknown';
      const ready = picked && form.name.trim() && text.length >= 40 && text.length <= 500 && form.license && (!needsReference || form.reference.trim()) && form.confirm;
      const create = async () => {
        setBusy('Adding it to the queue…'); setError('');
        try {
          const r = await call('catalog/clone', { voice_id: picked.voice_id, catalog_name: picked.name, name: form.name.trim(), language: form.language, reference_text: text, license: form.license, license_reference: needsReference ? form.reference.trim() : null, confirm: true });
          onQueued(r.job);
        } catch (err) { setError(err.message); setBusy(''); }
      };
      const langs = [...new Set([...(picked?.languages ?? []).filter((l) => languages.includes(l)), ...languages])];
      return h('div', { className: 'vvs-dialog', role: 'dialog', 'aria-label': 'Find a voice', onClick: (e) => e.target === e.currentTarget && onClose() },
        h('div', { className: 'vvs-card' },
          h('div', { className: 'vvs-row' }, h('strong', { style: { fontSize: 17 } }, 'Find a voice in the catalog'), h('button', { onClick: onClose }, 'Close')),
          h('p', null, 'Search by name or words, or paste a voice ID. Creating a voice synthesizes 10 to 20 seconds in it (catalog credits) and clones that into Voicebox. Creations wait in one queue and run one at a time.'),
          h('form', { className: 'vvs-row', onSubmit: search, style: { marginTop: 8 } },
            h('input', { 'aria-label': 'Search the catalog', value: q, maxLength: 100, autoFocus: true, placeholder: 'Voice name, words, or a voice ID', onChange: (e) => setQ(e.target.value), style: { flex: 1, minWidth: 0 } }),
            h('button', { type: 'submit', className: picked ? '' : 'vvs-p', disabled: !q.trim() || !!busy }, 'Search')),
          VOICE_ID.test(q.trim()) && h('small', null, 'Looks like a voice ID: it is looked up directly.'),
          result && !picked && h('div', { style: { marginTop: 10 }, 'data-testid': 'catalog-results' },
            result.voices.length === 0 && h('p', null, `No voice found for “${result.query}”.`),
            result.voices.map((v) => h('div', { key: v.voice_id, className: 'vvs-card', style: { marginBottom: 8, padding: 10 } },
              h('div', { className: 'vvs-row' }, h('strong', null, v.name), v.category && h('span', { className: 'vvs-tag' }, v.category), h('button', { className: 'vvs-p', onClick: () => choose(v) }, 'Choose')),
              h('small', { style: { display: 'block' } }, [...labelsOf(v), v.languages?.length ? v.languages.map((l) => LANG[l] ?? l).join(', ') : null].filter(Boolean).join(' · ') || ' '),
              v.description && h('small', { className: 'vvs-txt', style: { display: 'block' }, title: v.description }, v.description),
              h('div', { className: 'vvs-row', style: { marginTop: 6 } }, h('code', { style: { fontSize: 12, flex: 1 } }, v.voice_id), v.preview && h('audio', { controls: true, preload: 'none', src: `${BASE}catalog/preview?id=${v.voice_id}`, 'aria-label': `Preview of ${v.name}` })))),
            result.has_more && h('small', null, 'More voices match: refine the search or paste the voice ID.')),
          picked && h(React.Fragment, null,
            h('div', { className: 'vvs-card', style: { marginTop: 10, padding: 10 } },
              h('div', { className: 'vvs-row' }, h('strong', null, picked.name), h('code', { style: { fontSize: 12 } }, picked.voice_id), h('button', { type: 'button', onClick: () => setPicked(null) }, 'Change')),
              picked.preview && h('audio', { controls: true, preload: 'none', src: `${BASE}catalog/preview?id=${picked.voice_id}`, style: { width: '100%', marginTop: 6 } })),
            h('label', null, 'Name in Voicebox', h('input', { value: form.name, maxLength: 80, onChange: set('name') })),
            h('label', null, 'Language', h('select', { value: form.language, onChange: setLanguage }, langs.map((l) => h('option', { key: l, value: l }, LANG[l] ?? l)))),
            h('label', null, h('span', { className: 'vvs-row' }, h('span', { style: { flex: 1 } }, 'Reference text, spoken in this voice'), h('small', { className: text.length && (text.length < 40 || text.length > 500) ? 'vvs-warn' : '' }, `${text.length} / 500 · about ${Math.round(text.length / 15)} s`)),
              h('textarea', { value: form.text, maxLength: 500, style: { minHeight: 90 }, placeholder: 'Plain speakable text in the chosen language, 10 to 20 seconds, no stage directions', onChange: (e) => setForm({ ...form, text: e.target.value, edited: true }) })),
            h('label', null, 'License of this voice', h('select', { 'aria-label': 'License', value: form.license, onChange: set('license') }, h('option', { value: '' }, 'Choose a license'), LICENSES.map(([v, l]) => h('option', { key: v, value: v }, l)))),
            needsReference && h('label', null, 'Link or reference to the terms or permission', h('input', { value: form.reference, maxLength: 250, onChange: set('reference'), placeholder: 'https://…' })),
            h('small', null, 'The license is your declaration, recorded with the voice; it is not a verification of rights.'),
            h('label', { className: 'vvs-check', style: { marginTop: 10 } }, h('input', { type: 'checkbox', checked: form.confirm, onChange: set('confirm') }), 'Spend catalog credits to create this voice')),
          error && h('p', { className: 'vvs-err', role: 'alert' }, error),
          h('div', { className: 'vvs-row', style: { justifyContent: 'flex-end', marginTop: 8 } }, busy && h('small', null, busy), picked && h('button', { className: 'vvs-p', disabled: !ready || !!busy, onClick: create }, 'Create voice'))));
    }

    const jobLabel = (j) => j.status === 'queued' ? (j.ahead ? `Waiting, ${j.ahead} ahead of it` : 'Next in line')
      : j.status === 'running' ? 'Creating…' : j.status === 'done' ? 'Created' : j.status === 'cancelled' ? 'Cancelled' : `Failed${j.error ? `: ${j.error}` : ''}`;
    const DAY = 86400;

    // The Voicebox MCP's creation queue: what waits, what runs, what was made in the last day.
    function useQueue(onDone) {
      const [jobs, setJobs] = useState(null);
      const [error, setError] = useState('');
      const done = useRef(null);
      const load = useCallback(() => call('catalog/jobs').then((v) => {
        setJobs(v.jobs ?? []); setError('');
        const finished = new Set((v.jobs ?? []).filter((j) => j.status === 'done').map((j) => j.job_id));
        if (done.current && [...finished].some((id) => !done.current.has(id))) onDone();
        done.current = finished;
      }).catch((e) => setError(e.message)), [onDone]);
      const active = jobs?.some((j) => j.status === 'queued' || j.status === 'running');
      useEffect(() => { if (flags.catalog) load(); }, [load]);
      useEffect(() => { if (!flags.catalog) return undefined; const t = setInterval(() => { if (!document.hidden) load(); }, active ? 3000 : 30000); return () => clearInterval(t); }, [active, load]);
      const cancel = async (job) => { try { await call('catalog/cancel', { job }); } catch (e) { setError(e.message); } load(); };
      return { jobs, error, load, cancel };
    }

    function Queue({ queue }) {
      const recent = (queue.jobs ?? []).filter((j) => j.status === 'queued' || j.status === 'running' || Date.now() / 1000 - (j.finished_at ?? j.created_at) < DAY);
      if (!recent.length && !queue.error) return null;
      return h('div', { 'data-testid': 'voice-queue' }, h('h2', null, 'Voice creation queue'),
        queue.error && h('small', { className: 'vvs-err' }, queue.error),
        recent.map((j) => h('div', { key: j.job_id, className: 'vvs-card vvs-gen' },
          h('div', null, h('strong', null, j.name), ' ', h('small', null, [j.catalog_name && `from ${j.catalog_name}`, j.language, j.license ? LICENSE_LABEL[j.license] ?? j.license : 'license unknown'].filter(Boolean).join(' · ')),
            h('div', { className: j.status === 'failed' ? 'vvs-err' : 'vvs-muted', style: { fontSize: 12.5 } }, jobLabel(j))),
          j.status === 'running' && h('div', { style: { flex: 1, minWidth: 120 } }, h('div', { className: 'vvs-bar' }, h('i'))),
          h('small', null, ago(new Date((j.created_at ?? 0) * 1000).toISOString())),
          j.status === 'queued' && h('button', { onClick: () => queue.cancel(j.job_id) }, 'Cancel'))));
    }

    function Root() {
      return h(Page, { tabs: null });
    }
    const Icon = () => h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3' }));
    return { inject: ['slots'], async apply(ctx) { /* Listed in the command palette of the workbench (Vertex Server's workbench). */ if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === 'voice-studio')) panels.push(['voice-studio', 'Voice']); }
      let on = false;
      let setup = null;
      try { const v = await (await fetch(`${BASE}enabled`, { credentials: 'same-origin' })).json(); on = v.enabled === true && v.voicebox !== false; flags.voicebox = on; flags.catalog = v.catalog === true; flags.translate = v.translate === true; flags.write = v.write === true; flags.power = v.power === true; flags.fullStudio = v.fullStudio !== false; setup = Array.isArray(v.setup) && v.setup.length ? v.setup : null; } catch { on = false; }
      if (!on && setup) {
        // A dsh of one's own without Voicebox: the row opens a page that asks for the variables.
        const Setup = () => h('div', { style: { padding: 32, maxWidth: 640, lineHeight: 1.5 } }, h('h2', null, 'Voice: not configured'),
          h('p', null, 'The Voice page clones voices and speaks text with a Voicebox server of your own. Set these variables in the environment dsh starts with, then restart dsh:'),
          h('ul', null, setup.map((name) => h('li', { key: name }, h('code', null, name)))));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'voice-studio', order: 43, label: () => 'Voice' }, Icon));
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'voice-studio' }, Setup));
        return;
      }
      if (!on) return;
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'voice-studio', order: 43, label: () => 'Voice' }, Icon));
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'voice-studio' }, Root));
    } };
  },
});
