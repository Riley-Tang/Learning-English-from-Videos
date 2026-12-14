/* 老師模式（全部在瀏覽器裡）：選影片 → AI 轉逐字稿 → 校對 → 選詞塊、出題 → 匯出課程檔 */
'use strict';
(() => {
  const { h, $ } = SV;
  const app = $('#app');
  let P = null, T = null, lesson = null, player = null, sel = null, openId = null, videoURL = null;
  let saveTimer = null;
  const saveProject = () => {
    if (!P) return;
    P.transcript = T; P.lesson = lesson; P.updatedAt = Date.now();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => Store.put('projects', P.id, P).catch(() => SV.toast('草稿儲存失敗（空間不足？）')), 300);
  };
  const saveDraft = saveProject;
  const fmt = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  const norm = w => w.toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9']/g, '');
  const byId = id => T.sentences.find(s => s.id === id);
  const REQUIRED = ['zh', 'en_def'];
  const STAGE = { transcribe: '待轉錄', proofread: '校對逐字稿中', lesson: '設計課程中' };
  let spaceFn = null;
  SV.onSpace(() => spaceFn && spaceFn());
  const slug = name => (name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'video').slice(0, 30);
  function picker(accept, onFile) {
    const inp = h('input', { type: 'file', accept, class: 'hidden', onchange: e => { const f = e.target.files[0]; e.target.value = ''; if (f) onFile(f); } });
    document.body.append(inp);
    return inp;
  }

  function blankLesson(tr) {
    return { schema: 1, id: tr.id + '-L1', transcript: tr.id, title: tr.title || tr.id, range: null,
      warmup: { keywords: [], prompt: 'Look at the title and the keywords. What do you think this joke is about?' },
      gist: { questions: [] }, key_sentences: [], rewrite_sentence: null, excluded_sentences: [], targets: [] };
  }
  function normalizeLesson(l) {
    const b = blankLesson(T);
    l = { ...b, ...l, warmup: { ...b.warmup, ...(l.warmup || {}) }, gist: { ...b.gist, ...(l.gist || {}) } };
    l.translations = { ...(l.translations || {}) };
    l.targets = (l.targets || []).map(t => ({ collocations: [], ccq: [], register: 'informal', ...t, lemma: t.lemma || Levels.lemma(t.text) }));
    for (const t of l.targets) { while (t.ccq.length < 2) t.ccq.push({ q: '', answer: t.ccq.length === 0 }); while (t.collocations.length < 3) t.collocations.push(''); }
    return l;
  }

  /* ================= 首頁：備課專案 ================= */
  async function renderHome() {
    spaceFn = null; if (player) player.stop();
    P = null;
    const projects = (await Store.all('projects')).sort((x, y) => y.updatedAt - x.updatedAt);
    const newPick = picker('video/*,.mp4,.mov,.m4v,.webm', newProject);
    const pkgPick = picker('.json,application/json', importPackage);
    const rows = projects.map(pr => h('div', { class: 'card row' },
      h('div', { class: 'grow' }, h('h3', { class: 'en' }, (pr.lesson && pr.lesson.title) || (pr.transcript && pr.transcript.title) || pr.videoName),
        h('div', { class: 'small muted' }, `${STAGE[pr.stage]}・${pr.videoName}・${new Date(pr.updatedAt).toLocaleString('zh-TW', { hour12: false })}`)),
      h('button', { class: 'primary', onclick: () => openProject(pr.id) }, '開啟'),
      h('button', { class: 'ghost', onclick: async () => {
        if (!confirm('刪除這個備課專案？（已經匯出給學生的課程檔不受影響）')) return;
        await Store.del('projects', pr.id); await Store.delVideo('proj:' + pr.id); renderHome();
      } }, '刪除')));
    app.replaceChildren(h('main', {},
      h('h1', {}, '老師模式'),
      h('div', { class: 'card' },
        h('h2', {}, '準備一部新影片'),
        h('p', {}, '選一支 mp4 影片，網頁會用 AI 自動轉成逐字稿（影片不會上傳到任何地方）。建議用電腦的 Chrome 或 Edge。'),
        h('div', { class: 'row' },
          h('button', { class: 'primary big', onclick: () => newPick.click() }, '＋ 選擇影片'),
          h('button', { class: 'ghost', onclick: () => pkgPick.click() }, '📂 開啟課程檔（修改舊課程）'),
          h('button', { class: 'ghost', onclick: loadDemoProject }, '載入範例'))),
      h('h2', {}, '我的備課'),
      ...(rows.length ? rows : [h('p', { class: 'empty' }, '還沒有備課專案。')])));
  }
  async function createProject(video, extra) {
    const id = 'p' + Date.now();
    await Store.putVideo('proj:' + id, video);
    Store.persist();
    const pr = { id, createdAt: Date.now(), updatedAt: Date.now(), videoName: video.name, videoSize: video.size, stage: 'transcribe', transcript: null, lesson: null, ...extra };
    await Store.put('projects', id, pr);
    return pr;
  }
  async function newProject(file) {
    try { const pr = await createProject(file); openProject(pr.id); }
    catch (e) { SV.toast('無法儲存影片：' + (e.message || e)); }
  }
  async function importPackage(file) {
    let pkg;
    try { pkg = JSON.parse(await file.text()); } catch (e) { SV.toast('不是合法的課程檔'); return; }
    const err = LessonPkg.validate(pkg); if (err) { SV.toast(err); return; }
    const id = 'p' + Date.now();
    const pr = { id, createdAt: Date.now(), updatedAt: Date.now(), videoName: (pkg.video || {}).name || '', videoSize: (pkg.video || {}).size || 0,
      stage: 'lesson', transcript: pkg.transcript, lesson: pkg.lesson };
    await Store.put('projects', id, pr);
    openProject(id);
  }
  async function loadDemoProject() {
    try {
      const [pkg, v] = await Promise.all([fetch('demo/demo.lesson.json').then(r => r.json()), fetch('demo/demo.mp4').then(r => r.blob())]);
      const pr = await createProject(new File([v], 'demo.mp4', { type: 'video/mp4' }), { stage: 'lesson', transcript: pkg.transcript, lesson: pkg.lesson });
      openProject(pr.id);
    } catch (e) { SV.toast('範例下載失敗'); }
  }

  async function openProject(id) {
    P = await Store.get('projects', id);
    if (!P) { renderHome(); return; }
    T = P.transcript; lesson = P.lesson;
    videoURL = await Store.videoURL('proj:' + id);
    sel = null; openId = null;
    if (!videoURL) return renderNeedVideo();
    if (P.stage === 'transcribe' || !T) return renderTranscribe();
    if (P.stage === 'proofread') return renderProofread();
    lesson = normalizeLesson(lesson || blankLesson(T));
    renderEditor();
  }
  function renderNeedVideo() {
    const pick = picker('video/*,.mp4,.mov,.m4v,.webm', async f => {
      if (P.videoSize && f.size !== P.videoSize && !confirm('這支影片的大小和原本的不一樣，可能不是同一支影片（時間會對不上）。還是要用嗎？')) return;
      await Store.putVideo('proj:' + P.id, f); P.videoName = f.name; P.videoSize = f.size; await Store.put('projects', P.id, P); openProject(P.id);
    });
    app.replaceChildren(h('main', {}, h('div', { class: 'card' }, h('h2', {}, '請選擇這課的影片'),
      h('p', {}, `這台電腦上還沒有這課的影片（${P.videoName || '原始影片'}）。請選擇同一支影片檔。`),
      h('div', { class: 'row' }, h('button', { class: 'primary big', onclick: () => pick.click() }, '🎬 選擇影片'),
        h('button', { class: 'ghost', onclick: renderHome }, '← 回列表')))));
  }

  /* ================= 轉逐字稿（瀏覽器內 Whisper） ================= */
  const MODELS = [
    ['Xenova/whisper-base.en', '標準（建議）：下載約 150 MB'],
    ['Xenova/whisper-small.en', '較準但較慢：下載約 500 MB'],
    ['Xenova/whisper-tiny.en', '最快但較不準：下載約 75 MB'],
  ];
  function renderTranscribe() {
    let worker = null, cancelled = false;
    const video = h('video', { src: videoURL, controls: true, preload: 'metadata', playsinline: true });
    const model = h('select', {}, MODELS.map(([v, l]) => h('option', { value: v }, l)));
    const status = h('p', { 'aria-live': 'polite' }, '');
    const bar = h('div', { class: 'bar' }, h('i', { style: 'width:0%' }));
    const startBtn = h('button', { class: 'primary big', onclick: start }, '▶ 開始轉錄');
    const cancelBtn = h('button', { class: 'ghost hidden', onclick: () => { cancelled = true; if (worker) worker.terminate(); status.textContent = '已取消。'; startBtn.disabled = false; cancelBtn.classList.add('hidden'); } }, '取消');
    const setBar = f => { bar.firstChild.style.width = Math.round(f * 100) + '%'; };
    app.replaceChildren(h('main', {},
      h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { if (worker) worker.terminate(); renderHome(); } }, '← 回列表'), h('h1', { class: 'grow' }, '轉成逐字稿')),
      h('div', { class: 'sticky-video' }, h('div', { class: 'video-wrap' }, video)),
      h('div', { class: 'card' },
        h('p', {}, `影片：${P.videoName}`),
        h('label', { class: 'field' }, h('span', {}, 'AI 模型'), model),
        h('p', { class: 'small muted' }, '第一次使用要下載模型，之後會存在瀏覽器裡。轉錄時請不要關掉這個分頁；5 分鐘的影片在一般筆電約需 3–10 分鐘。'),
        h('div', { class: 'row' }, startBtn, cancelBtn), bar, status)));

    async function start() {
      cancelled = false; startBtn.disabled = true; cancelBtn.classList.remove('hidden');
      status.textContent = '讀取影片的聲音…'; setBar(0);
      let samples;
      try { samples = await TX.decodeAudio(await Store.get('videos', 'proj:' + P.id)); }
      catch (e) { status.textContent = '無法讀取這支影片的聲音。請改用電腦版 Chrome / Edge，影片用 mp4。'; startBtn.disabled = false; cancelBtn.classList.add('hidden'); return; }
      if (cancelled) return;
      const parts = TX.splitAudio(samples);
      const duration = samples.length / 16000;
      const all = [];
      let idx = 0, t0 = 0;
      worker = new Worker('js/asr-worker.js', { type: 'module' });
      const send = () => { const p = parts[idx]; worker.postMessage({ type: 'chunk', index: idx, audio: p.audio.slice() }); };
      worker.onerror = e => { status.textContent = '轉錄程式載入失敗：' + (e.message || '請確認有網路，並使用 Chrome / Edge'); startBtn.disabled = false; cancelBtn.classList.add('hidden'); };
      worker.onmessage = async ({ data }) => {
        if (cancelled) return;
        if (data.type === 'download') {
          status.textContent = `下載 AI 模型：${(data.loaded / 1048576).toFixed(0)} / ${(data.total / 1048576).toFixed(0)} MB`;
          setBar(data.loaded / data.total);
        } else if (data.type === 'ready') {
          if (t0) return;   // GPU 失敗改用一般模式時會再送一次 ready
          status.textContent = `模型準備好了（${data.device === 'webgpu' ? 'GPU 加速' : '一般模式'}），開始轉錄…`; setBar(0);
          t0 = performance.now(); send();
        } else if (data.type === 'chunk') {
          const p = parts[data.index];
          const plen = p.audio.length / 16000;
          for (const c of data.chunks) {
            const st = (c.start ?? 0), en = (c.end ?? plen);
            all.push({ start: p.offset + st, end: p.offset + Math.min(en, plen), text: c.text });
          }
          idx++;
          setBar(idx / parts.length);
          const per = (performance.now() - t0) / idx / 1000;
          if (idx < parts.length) {
            status.textContent = `轉錄中：${fmt(parts[idx].offset)} / ${fmt(duration)}（大約還要 ${Math.ceil(per * (parts.length - idx) / 60)} 分鐘）`;
            send();
          } else {
            worker.terminate();
            const sentences = TX.splitSentences(TX.wordsFromChunks(all));
            TX.renumber(sentences);
            const base = slug(P.videoName);
            T = { id: base, title: P.videoName.replace(/\.[^.]+$/, ''), duration: Math.round(duration * 100) / 100, sentences };
            P.raw = all; P.stage = 'proofread'; lesson = null;
            saveProject();
            SV.toast(`完成！共 ${sentences.length} 句`);
            renderProofread();
          }
        } else if (data.type === 'error') {
          status.textContent = '發生錯誤：' + data.message; startBtn.disabled = false; cancelBtn.classList.add('hidden'); worker.terminate();
        }
      };
      worker.postMessage({ type: 'load', model: model.value });
    }
  }

  /* ================= 校對逐字稿 ================= */
  function renderProofread() {
    const video = h('video', { src: videoURL, controls: true, preload: 'auto', playsinline: true });
    player = new SV.ClipPlayer(video);
    spaceFn = () => (video.paused ? video.play() : player.stop());
    const list = h('div', {});
    let tmp = 0;
    const draw = () => {
      list.replaceChildren(...T.sentences.map((s, i) => {
        const txt = h('textarea', { class: 'en', rows: 2, value: s.text, 'aria-label': `第 ${i + 1} 句`, oninput: e => { s.text = e.target.value; saveProject(); } });
        const num = (k) => h('input', { type: 'number', step: '0.1', min: '0', value: s[k].toFixed(1), style: 'width:6em', 'aria-label': k === 'start' ? '開始秒數' : '結束秒數',
          onchange: e => { const v = parseFloat(e.target.value); if (!isNaN(v)) { s[k] = v; saveProject(); } } });
        return h('div', { class: 'card', style: 'padding:.6rem .8rem;margin-bottom:.5rem' },
          h('div', { class: 'row small' }, h('b', {}, `${i + 1}.`), h('button', { onclick: () => player.play(s.start, s.end), title: '播放這句' }, '▶'),
            num('start'), '–', num('end'), h('span', { class: 'muted' }, '秒'), h('span', { class: 'grow' }),
            h('button', { class: 'ghost', disabled: i === T.sentences.length - 1, title: '把下一句接在這句後面', onclick: () => {
              const n = T.sentences[i + 1];
              s.text = (s.text + ' ' + n.text).trim(); s.end = n.end; s.words = (s.words || []).concat(n.words || []);
              T.sentences.splice(i + 1, 1); saveProject(); draw();
            } }, '⤵ 併入下一句'),
            h('button', { class: 'ghost', title: '先在文字裡點一下要拆開的位置', onclick: () => {
              const text = txt.value;
              let pos = txt.selectionStart;
              while (pos > 0 && pos < text.length && !/\s/.test(text[pos - 1]) && !/\s/.test(text[pos])) pos++;   // 對齊到字和字之間
              const left = text.slice(0, pos).trim(), right = text.slice(pos).trim();
              if (!left || !right) { SV.toast('先在文字裡點一下要拆開的位置，再按「拆開」'); return; }
              const mid = Math.round((s.start + (s.end - s.start) * left.length / (left.length + right.length)) * 100) / 100;
              const n = { id: 'x' + (++tmp), start: mid, end: s.end, text: right, words: null };
              s.text = left; s.end = mid; s.words = null;
              T.sentences.splice(i + 1, 0, n); saveProject(); draw();
            } }, '✂ 拆開'),
            h('button', { class: 'danger', onclick: () => { if (confirm('刪除這一句？')) { T.sentences.splice(i, 1); saveProject(); draw(); } } }, '刪除')),
          txt);
      }));
    };
    const title = h('input', { class: 'en', value: T.title, oninput: e => { T.title = e.target.value; saveProject(); } });
    const finishBtn = () => h('button', { class: 'primary big', onclick: finishProofread }, '校對完成，開始設計課程 →');
    app.replaceChildren(h('div', { class: 'teacher-layout' },
      h('section', {},
        h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { player.stop(); renderHome(); } }, '← 回列表'), h('h1', { class: 'grow' }, '校對逐字稿')),
        h('div', { class: 'video-wrap' }, video),
        h('div', { class: 'card', style: 'margin-top:.8rem' },
          h('label', { class: 'field' }, h('span', {}, '影片標題（學生看得到）'), title),
          h('p', { class: 'small' }, '逐句按 ▶ 聽，把 AI 聽錯的字改正。一句太長可以「拆開」（先在文字裡點要拆開的位置），太短可以「併入下一句」；笑聲、音樂之類不是台詞的句子請刪除。改好的內容會自動儲存。'),
          lesson ? h('p', { class: 'small warn' }, '這部影片已經有設計好的課程：改動句子後，系統會盡量把詞塊對回原句，對不上的會提醒你。') : null,
          finishBtn())),
      h('section', {}, list, h('div', { class: 'nav-bottom' }, h('span'), finishBtn()))));
    draw();
  }
  function finishProofread() {
    if (player) player.stop();
    T.sentences = T.sentences.filter(s => s.text.trim());
    for (const s of T.sentences) {
      if (!(s.end > s.start)) s.end = s.start + 0.5;
      TX.retime(s);
    }
    const map = TX.renumber(T.sentences);
    const lost = [];
    if (lesson) {
      const m = id => map[id] || null;
      lesson.key_sentences = (lesson.key_sentences || []).map(m).filter(Boolean);
      lesson.excluded_sentences = (lesson.excluded_sentences || []).map(m).filter(Boolean);
      lesson.translations = Object.fromEntries(Object.entries(lesson.translations || {}).map(([k, v]) => [m(k), v]).filter(([k]) => k));
      lesson.rewrite_sentence = lesson.rewrite_sentence ? m(lesson.rewrite_sentence) : null;
      if (lesson.range) lesson.range = { from: lesson.range.from ? m(lesson.range.from) : null, to: lesson.range.to ? m(lesson.range.to) : null };
      lesson.targets = (lesson.targets || []).filter(t => {
        const sid = m(t.sentence), s = sid && byId(sid);
        const ok = s && t.word_range[1] < s.words.length
          && s.words.slice(t.word_range[0], t.word_range[1] + 1).map(w => norm(w.w)).join(' ') === t.text.split(/\s+/).map(norm).join(' ');
        if (ok) { t.sentence = sid; return true; }
        const loc = locate(t.text, sid);
        if (loc) { t.sentence = loc.sid; t.word_range = [loc.a, loc.b]; return true; }
        lost.push(t.text); return false;
      });
    }
    P.stage = 'lesson';
    lesson = normalizeLesson(lesson || blankLesson(T));
    saveProject();
    if (lost.length) alert('這些詞塊在改過的逐字稿裡找不到，已經移除：\n' + lost.join('、'));
    renderEditor();
  }

  /* ================= 編輯器 ================= */
  function renderEditor() {
    const video = h('video', { src: videoURL, controls: true, preload: 'auto', playsinline: true });
    player = new SV.ClipPlayer(video);
    spaceFn = () => (video.paused ? video.play() : player.stop());
    app.replaceChildren(h('div', { class: 'teacher-layout' },
      h('section', {},
        h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { player.stop(); renderHome(); } }, '← 回列表'),
          h('h2', { class: 'en grow' }, T.title),
          h('button', { class: 'ghost', onclick: () => { player.stop(); P.stage = 'proofread'; saveProject(); renderProofread(); } }, '✎ 修改逐字稿')),
        h('div', { class: 'video-wrap' }, video),
        h('p', { class: 'small muted' }, '在句子上「拖曳」選取詞塊（或點第一個字，再按住 Shift 點最後一個字）；點黃色的字可以打開那個詞塊。',
          h('br'), h('span', { class: 'tw lv3' }, '藍色虛線'), '＝第三級　', h('span', { class: 'tw lv4' }, '紫色底線'), '＝第四級（大考中心詞彙表）'),
        h('div', { class: 'card', id: 'selbar', style: 'position:sticky;top:0;z-index:3;margin:.4rem 0;min-height:6.2em' }),
        h('div', { class: 'transcript', id: 'transcript' })),
      h('section', { id: 'side' })));
    drawTranscript(); drawSelbar(); drawSide();
  }

  function targetAt(sid, i) { return lesson.targets.find(t => t.sentence === sid && i >= t.word_range[0] && i <= t.word_range[1]); }
  function inRange(idx) {
    const r = lesson.range || {};
    const from = r.from ? T.sentences.findIndex(s => s.id === r.from) : 0;
    const to = r.to ? T.sentences.findIndex(s => s.id === r.to) : T.sentences.length - 1;
    return idx >= from && idx <= to;
  }

  function drawTranscript() {
    const box = $('#transcript');
    const st = box.scrollTop;
    const ex = new Set(lesson.excluded_sentences), key = new Set(lesson.key_sentences);
    box.replaceChildren(...T.sentences.map((s, si) => {
      const stext = h('div', { class: 'stext en', 'data-s': s.id });
      s.words.forEach((w, i) => {
        const t = targetAt(s.id, i);
        const lv = Levels.of(w.w);
        stext.append(h('span', { class: 'tw' + (t ? ' tgt' : '') + (lv === 3 || lv === 4 ? ' lv' + lv : ''), 'data-s': s.id, 'data-i': i,
          title: t ? t.text : lv ? `第 ${lv} 級` : null }, w.w), ' ');
      });
      const tb = (label, on, fn, title) => h('button', { 'aria-pressed': String(!!on), title, onclick: fn }, label);
      return h('div', { class: 'sent' + (inRange(si) ? '' : ' out') + (ex.has(s.id) ? ' excluded' : '') + (key.has(s.id) ? ' key' : ''), id: 'row-' + s.id },
        h('div', { class: 'time' }, s.id, h('br'), fmt(s.start),
          lesson.gist.questions.some(q => q.after === s.id) ? h('div', { class: 'qmark', title: '這句播完後出理解題' }, '❓ 出題') : null),
        stext,
        h('input', { class: 'zh-line', value: lesson.translations[s.id] || '', placeholder: '中文字幕（可由 AI 產生）', 'aria-label': `${s.id} 中文字幕`,
          oninput: e => { const v = e.target.value.trim(); if (v) lesson.translations[s.id] = v; else delete lesson.translations[s.id]; saveDraft(); } }),
        h('div', { class: 'tools' },
          h('button', { onclick: () => player.play(s.start, s.end), title: '播放這句' }, '▶'),
          tb('★ 重點句', key.has(s.id), () => toggleList('key_sentences', s.id), 'B 級聽打用的句子'),
          tb('🚫 不考', ex.has(s.id), () => toggleList('excluded_sentences', s.id), '粗話或敏感內容：學生端不顯示、不考'),
          h('button', { onclick: () => setRange('from', s.id), title: '課程從這句開始' }, '⤒ 起點'),
          h('button', { onclick: () => setRange('to', s.id), title: '課程到這句結束' }, '⤓ 終點')));
    }));
    box.scrollTop = st;
    paintSel();
  }
  function toggleList(k, id) {
    const a = lesson[k]; const i = a.indexOf(id);
    if (i >= 0) a.splice(i, 1); else a.push(id);
    a.sort(); changed();
  }
  function setRange(which, id) {
    lesson.range = { ...(lesson.range || {}), [which]: id };
    const r = lesson.range, ids = T.sentences.map(s => s.id);
    if (r.from && r.to && ids.indexOf(r.from) > ids.indexOf(r.to)) { SV.toast('起點不能在終點後面'); delete r[which]; }
    changed();
  }
  function changed() { saveDraft(); drawTranscript(); drawSide(); }

  /* ---------- 選取詞塊（滑鼠拖曳 / Shift 點選） ---------- */
  let drag = null;
  document.addEventListener('pointerdown', e => {
    const w = e.target.closest && e.target.closest('.tw'); if (!w || e.button !== 0) return;
    e.preventDefault();
    const sid = w.dataset.s, i = +w.dataset.i;
    if (e.shiftKey && sel && sel.sid === sid) { sel = { sid, a: Math.min(sel.a, i), b: Math.max(sel.b, i) }; drag = null; }
    else { sel = { sid, a: i, b: i }; drag = { sid, i, moved: false }; }
    paintSel(); drawSelbar();
  });
  document.addEventListener('pointermove', e => {
    if (!drag) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const w = el && el.closest && el.closest('.tw');
    if (!w || w.dataset.s !== drag.sid) return;
    const i = +w.dataset.i;
    if (i !== drag.i) drag.moved = true;
    sel = { sid: drag.sid, a: Math.min(drag.i, i), b: Math.max(drag.i, i) };
    paintSel(); drawSelbar();
  });
  document.addEventListener('pointerup', () => {
    if (!drag) return;
    if (!drag.moved) {
      const t = targetAt(drag.sid, drag.i);
      if (t) { openId = t.id; sel = null; drawSelbar(); paintSel(); drawTargets(); const el = $('#tgt-' + t.id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    }
    drag = null;
  });
  function paintSel() {
    document.querySelectorAll('.tw.sel').forEach(x => x.classList.remove('sel'));
    if (!sel) return;
    for (let i = sel.a; i <= sel.b; i++) { const w = document.querySelector(`.tw[data-s="${sel.sid}"][data-i="${i}"]`); if (w) w.classList.add('sel'); }
  }
  function selText(sid, a, b) {
    const ws = byId(sid).words.slice(a, b + 1).map(w => w.w);
    ws[0] = ws[0].replace(/^[^\w']+/, ''); ws[ws.length - 1] = ws[ws.length - 1].replace(/[^\w']+$/, '');
    return ws.join(' ');
  }
  function drawSelbar() {
    const bar = $('#selbar'); if (!bar) return;
    if (!sel) { bar.replaceChildren(h('span', { class: 'muted small' }, `尚未選取。目標詞塊：${lesson.targets.length} 個（建議 8–12 個）`)); return; }
    const text = selText(sel.sid, sel.a, sel.b);
    const overlap = lesson.targets.some(t => t.sentence === sel.sid && !(sel.b < t.word_range[0] || sel.a > t.word_range[1]));
    bar.replaceChildren(h('div', { class: 'row' },
      h('span', {}, '已選取：', h('b', { class: 'en' }, text), h('span', { class: 'small muted' }, `（${sel.sid}）`)),
      h('span', { class: 'grow' }),
      h('button', { class: 'primary', disabled: overlap, title: overlap ? '和已有的詞塊重疊' : '', onclick: addTarget }, '＋ 設為目標詞塊'),
      h('button', { class: 'ghost', onclick: () => { sel = null; paintSel(); drawSelbar(); } }, '清除')),
      h('p', { class: 'small warn' }, overlap ? '和已有的詞塊重疊，請先刪掉舊的或改選其他字。' : ''));
  }
  function newTargetId() { let n = 1; while (lesson.targets.some(t => t.id === 't' + n)) n++; return 't' + n; }
  function addTarget() {
    if (!sel) return;
    const text = selText(sel.sid, sel.a, sel.b);
    const t = { id: newTargetId(), text, lemma: Levels.lemma(text), sentence: sel.sid, word_range: [sel.a, sel.b],
      pos: '', zh: '', en_def: '', collocations: ['', '', ''], register: 'informal', role_in_joke: '',
      ccq: [{ q: '', answer: true }, { q: '', answer: false }], example_new: '' };
    lesson.targets.push(t);
    sortTargets();
    openId = t.id; sel = null;
    changed(); drawSelbar();
    const el = $('#tgt-' + t.id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function sortTargets() {
    const order = Object.fromEntries(T.sentences.map((s, i) => [s.id, i]));
    lesson.targets.sort((x, y) => order[x.sentence] - order[y.sentence] || x.word_range[0] - y.word_range[0]);
  }

  /* ================= 右側面板 ================= */
  function drawSide() {
    const side = $('#side');
    const st = side.scrollTop;
    side.replaceChildren(secAI(), secInfo(), secWarmup(), secGist(), secTargetsCard(), secExport());
    drawTargets(); drawSelbar();
    side.scrollTop = st;
  }
  const inputField = (label, obj, key, opts = {}) => h('label', { class: 'field' }, h('span', {}, label),
    h(opts.area ? 'textarea' : 'input', { class: opts.en ? 'en' : '', value: obj[key] ?? '', placeholder: opts.ph || '', rows: opts.rows || 2,
      oninput: e => { obj[key] = e.target.value; saveDraft(); opts.after && opts.after(); } }));

  function secInfo() {
    const r = lesson.range || {};
    const key = lesson.key_sentences.filter(byId);
    return h('div', { class: 'card' }, h('h2', {}, '① 課程資訊'),
      h('div', { class: 'grid2' }, inputField('課程標題（學生看得到）', lesson, 'title', { en: true }),
        inputField('課程代號（檔名用，英數字）', lesson, 'id', { ph: 'demo-L1' })),
      h('p', { class: 'small' }, `使用範圍：${r.from || '開頭'} → ${r.to || '結尾'}　`,
        lesson.range ? h('button', { class: 'ghost', onclick: () => { lesson.range = null; changed(); } }, '用整支影片') : null),
      h('p', { class: 'small' }, `★ 重點句（B 級聽打）：${key.length ? key.join('、') : '還沒選（會改用有目標詞的句子）'}`),
      lesson.excluded_sentences.length ? h('p', { class: 'small' }, `🚫 不考：${lesson.excluded_sentences.join('、')}`) : null);
  }
  function secWarmup() {
    const kw = h('input', { class: 'en', value: lesson.warmup.keywords.join(', '), placeholder: 'dating app, match, dentist',
      oninput: e => { lesson.warmup.keywords = e.target.value.split(/[,，]/).map(x => x.trim()).filter(Boolean); saveDraft(); cnt.textContent = `${lesson.warmup.keywords.length} 個`; } });
    const cnt = h('span', { class: 'small muted' }, `${lesson.warmup.keywords.length} 個`);
    return h('div', { class: 'card' }, h('h2', {}, '② 暖身'),
      h('label', { class: 'field' }, h('span', {}, '暖身關鍵字 3–5 個（用逗號分隔；不要洩漏笑點）'), kw, cnt),
      inputField('暖身提問', lesson.warmup, 'prompt', { en: true }));
  }
  function secGist() {
    const box = h('div', { class: 'card' }, h('h2', {}, '③ 分段理解題'),
      h('p', { class: 'small muted' }, '學生看完一段影片就回答那一段的題目。「出題時間」選「整段看完後」的題目，會在最後一起作答。'));
    const sents = lessonSentences();
    lesson.gist.questions.forEach((q, qi) => {
      const ansSel = h('select', { 'aria-label': '正確答案', onchange: e => { q.answer = +e.target.value; saveDraft(); } });
      const fillAns = () => { ansSel.replaceChildren(...q.options.map((o, i) => h('option', { value: i, selected: i === q.answer }, `${String.fromCharCode(65 + i)}. ${o}`))); };
      fillAns();
      const afterSel = h('select', { 'aria-label': '出題時間', onchange: e => { q.after = e.target.value || null; changed(); } },
        h('option', { value: '', selected: !q.after }, '整段看完後'),
        sents.map(s => h('option', { value: s.id, selected: q.after === s.id }, `${s.id}（${fmt(s.end)}）${s.text.slice(0, 40)} 之後`)));
      box.append(h('div', { class: 'target-item', style: 'padding:.5rem .8rem' },
        h('label', { class: 'field' }, h('span', {}, '出題時間：播完哪一句之後'), afterSel),
        inputField(`第 ${qi + 1} 題`, q, 'q', { en: true }),
        h('label', { class: 'field' }, h('span', {}, '選項（一行一個）'), h('textarea', { class: 'en', rows: 4, value: q.options.join('\n'),
          oninput: e => { q.options = e.target.value.split('\n').map(x => x.trim()).filter(Boolean); if (q.answer >= q.options.length) q.answer = 0; fillAns(); saveDraft(); } })),
        h('div', { class: 'row' }, h('span', {}, '正確答案'), h('div', { class: 'grow' }, ansSel),
          h('button', { class: 'danger', onclick: () => { lesson.gist.questions.splice(qi, 1); changed(); } }, '刪除'))));
    });
    box.append(h('button', { onclick: () => { lesson.gist.questions.push({ q: '', options: [], answer: 0, after: null }); changed(); } }, '＋ 新增題目'),
      h('p', { class: 'small muted' }, '「觀眾為什麼笑？」由老師在課堂上口頭討論，程式裡不放。'));
    return box;
  }
  function secTargetsCard() {
    return h('div', { class: 'card' }, h('h2', {}, '④ 目標詞塊 ', h('span', { id: 'tcount', class: 'small' })),
      h('p', { class: 'small muted' }, '在左邊逐字稿選字後按「設為目標詞塊」。L3、L4 是大考中心詞彙表的級別。'),
      h('div', { id: 'targets' }));
  }
  const incomplete = t => REQUIRED.some(k => !String(t[k] || '').trim()) || t.ccq.some(c => !c.q.trim());
  function drawTargets() {
    const box = $('#targets'); if (!box) return;
    const n = lesson.targets.length;
    $('#tcount').textContent = `${n} 個` + (n < 8 ? '（建議至少 8 個）' : n > 12 ? '（建議不超過 12 個）' : ' ✓');
    $('#tcount').className = 'small ' + (n >= 8 && n <= 12 ? 'okmsg' : 'warn');
    box.replaceChildren(...lesson.targets.map(t => {
      const d = h('details', { class: 'target-item' + (incomplete(t) ? ' incomplete' : ''), id: 'tgt-' + t.id, open: openId === t.id,
        ontoggle: e => { if (e.target.open) openId = t.id; } });
      const refresh = () => d.classList.toggle('incomplete', incomplete(t));
      const s = byId(t.sentence);
      const reg = h('select', { onchange: e => { t.register = e.target.value; saveDraft(); } },
        ['slang', 'informal', 'neutral'].map(v => h('option', { value: v, selected: t.register === v }, v)));
      d.append(h('summary', {}, h('span', { class: 'en' }, t.lemma && t.lemma !== t.text ? `${t.lemma}（原文 ${t.text}）` : t.text), Levels.ofPhrase(t.text) ? h('span', { class: 'lvbadge lvb' + Levels.ofPhrase(t.text) }, `L${Levels.ofPhrase(t.text)}`) : null, h('span', { class: 'small muted' }, `${t.sentence}・${t.zh || ''}`)),
        h('div', { class: 'body' },
          h('p', { class: 'small en muted' }, s ? s.text : '（找不到句子）'),
          h('div', { class: 'row' },
            h('button', { onclick: () => s && player.play(s.words[t.word_range[0]].start, s.words[t.word_range[1]].end) }, '▶ 詞塊'),
            h('button', { onclick: () => s && player.play(s.start, s.end) }, '▶ 整句'),
            h('button', { onclick: () => { const r = $('#row-' + t.sentence); r && r.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, '在逐字稿中顯示'),
            h('span', { class: 'grow' }),
            h('button', { class: 'danger', onclick: () => { if (confirm(`刪除「${t.text}」？`)) { lesson.targets = lesson.targets.filter(x => x !== t); changed(); } } }, '刪除')),
          inputField('字典形（動詞還原原形；學生的字卡和詞彙本顯示這個）', t, 'lemma', { en: true, ph: t.text }),
          h('div', { class: 'grid2' }, inputField('中文意思 *', t, 'zh', { after: refresh }), inputField('詞性', t, 'pos', { ph: 'phrasal verb' })),
          inputField('英文定義 *', t, 'en_def', { en: true, after: refresh }),
          h('label', { class: 'field' }, h('span', {}, '搭配詞（3 個）'),
            h('div', { class: 'row' }, [0, 1, 2].map(i => h('div', { class: 'grow' }, h('input', { class: 'en', value: t.collocations[i] || '',
              oninput: e => { t.collocations[i] = e.target.value; saveDraft(); } }))))),
          h('label', { class: 'field' }, h('span', {}, '語域'), reg),
          inputField('在段子中的作用', t, 'role_in_joke', { area: true }),
          ...t.ccq.map((c, i) => h('label', { class: 'field' }, h('span', {}, `CCQ 是非題 ${i + 1} *`),
            h('div', { class: 'ccq-row' }, h('input', { class: 'en', value: c.q, placeholder: 'Did he plan this?', oninput: e => { c.q = e.target.value; saveDraft(); refresh(); } }),
              h('select', { onchange: e => { c.answer = e.target.value === 'true'; saveDraft(); } },
                h('option', { value: 'true', selected: c.answer === true }, 'Yes'), h('option', { value: 'false', selected: c.answer === false }, 'No'))))),
          inputField('換一個情境的例句', t, 'example_new', { en: true })));
      return d;
    }));
  }

  /* ---------- AI 草稿 ---------- */
  function lessonSentences() {
    const ex = new Set(lesson.excluded_sentences);
    return T.sentences.filter((s, i) => inRange(i) && !ex.has(s.id));
  }
  /** 逐字稿中屬於某一級的字（去重、保留第一次出現的句子） */
  function levelWords(lv) {
    const seen = new Map();
    for (const s of lessonSentences()) for (const w of s.words) {
      const k = w.w.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, '');
      if (k && !seen.has(k) && Levels.of(k) === lv) seen.set(k, s.id);
    }
    return [...seen].map(([w, sid]) => `${w}(${sid})`);
  }
  function buildPrompt() {
    const lines = lessonSentences().map(s => `[${s.id} ${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.text}`);
    const kept = lesson.targets.length
      ? `\n老師已經選好下列詞塊，請保留（text 與 sentence 照抄）並補齊欄位，再補足到 8–12 個：\n${lesson.targets.map(t => `- "${t.text}"（${t.sentence}）`).join('\n')}\n`
      : '';
    return `你是台灣高中英文老師的備課助手。以下是一段英文脫口秀影片的逐字稿（每行格式：[句子編號 開始秒-結束秒] 句子）。學生是台灣高中生，程度 CEFR B1–B2。請幫我設計一整課教材，老師只負責檢查品質。

【1. 目標詞塊 targets：8–12 個】
選字原則（依優先順序）：
(a) 優先選含有大考中心《高中英文參考詞彙表》第三、四級單字的詞塊。下面已列出逐字稿中屬於第三、四級的字，請優先從這些字挑。
(b) 和這部影片主題密切相關、理解內容不可缺少的字詞；這類字就算不在第三、四級也可以選，但第五、六級或表外的字最多 3 個。
(c) 以「詞塊」為單位：盡量選包含該字的常見搭配詞、片語動詞或固定說法（例如 make a decision、end up），而不只是單字。
避開：第一、二級的簡單字（除非是片語的一部分）、專有名詞、粗話。
text 必須和逐字稿裡的字完全相同、而且是同一句裡連續的字；sentence 填句子編號。
lemma 是給學生記的字典形：動詞一律還原成原形（過去式、過去分詞、第三人稱單數 -s 都要還原，例如 kept telling → keep telling、says → say、was → be），其他字維持原樣。zh、en_def、搭配詞和例句都以 lemma 為準。
${kept}
【2. 暖身】warmup_keywords：3–5 個暖身關鍵字（不要洩漏笑點）；warmup_prompt：一句簡單的英文暖身提問。

【3. 分段理解題 segments】依內容轉折把影片分成 3–5 段（每段約 30–90 秒），after 填該段「最後一句」的句子編號（依時間順序）。每段出 1–2 題四選一的英文選擇題，考這一段的內容大意或重要細節，不要考單字定義，用 B1 程度的英文。answer 是正確選項的索引（從 0 起算），各題的正確答案位置要分散。

【4. 重點句】key_sentences：2–4 個最重要或笑點所在的句子編號（學生 B 級聽打用）。

【5. 不適合的內容】excluded_sentences：含粗話、歧視或不適合高中生的句子編號，沒有就給空陣列。

【6. 標題】title：簡短的英文課程標題。

【7. 中文字幕 translations】為上面逐字稿的「每一句」提供自然、口語的繁體中文翻譯（台灣用語），給學生當中文字幕。笑點要翻得讓台灣高中生看得懂，必要時可以意譯。

只輸出一個 JSON 物件，不要其他文字，格式如下：
{
  "title": "",
  "targets": [
    {"text": "（逐字稿原文）", "lemma": "（字典形）", "sentence": "s001", "pos": "", "zh": "（繁體中文意思）", "en_def": "（簡單英文定義）",
     "collocations": ["", "", ""], "register": "slang | informal | neutral",
     "role_in_joke": "（繁體中文，說明它在段子或內容裡的作用）",
     "ccq": [{"q": "", "answer": true}, {"q": "", "answer": false}],
     "example_new": "（換一個情境、貼近台灣高中生生活的例句）"}
  ],
  "warmup_keywords": [],
  "warmup_prompt": "",
  "segments": [{"after": "s010", "questions": [{"q": "", "options": ["", "", "", ""], "answer": 0}]}],
  "key_sentences": [],
  "excluded_sentences": [],
  "translations": {"s001": "（第一句的中文翻譯）", "s002": "……"}
}
CCQ 是兩題 B1 程度的英文是非題，一題答案 true、一題 false，用來確認學生真的懂這個詞塊的意思。

逐字稿中屬於第三級的字：${levelWords(3).join(', ') || '（無）'}
逐字稿中屬於第四級的字：${levelWords(4).join(', ') || '（無）'}

逐字稿：
${lines.join('\n')}`;
  }
  function buildTranslatePrompt() {
    const lines = lessonSentences().map(s => `[${s.id}] ${s.text}`);
    return `以下是一段英文脫口秀影片的逐字稿（每行格式：[句子編號] 句子），要給台灣高中生當中文字幕。請為「每一句」提供自然、口語的繁體中文翻譯（台灣用語），笑點要翻得讓台灣高中生看得懂，必要時可以意譯。

只輸出一個 JSON 物件，不要其他文字，格式如下：
{"translations": {"s001": "（中文翻譯）", "s002": "……"}}

逐字稿：
${lines.join('\n')}`;
  }
  function locate(text, sid) {
    const want = text.split(/\s+/).map(norm).filter(Boolean);
    if (!want.length) return null;
    const ex = new Set(lesson.excluded_sentences);
    const cands = [byId(sid), ...T.sentences.filter((s, i) => inRange(i) && !ex.has(s.id))].filter(Boolean);
    for (const s of cands) {
      const ws = s.words.map(w => norm(w.w));
      for (let i = 0; i + want.length <= ws.length; i++) if (want.every((w, k) => ws[i + k] === w)) return { sid: s.id, a: i, b: i + want.length - 1 };
    }
    return null;
  }
  function applyAI(raw, replace) {
    let data;
    try {
      const x = raw.replace(/```(?:json)?/g, '');
      data = JSON.parse(x.slice(x.indexOf('{'), x.lastIndexOf('}') + 1));
    } catch (e) { return { error: 'JSON 格式不對，請確認貼上的是完整的 JSON（從 { 到 }）。' }; }
    const ids = new Set(T.sentences.map(s => s.id));
    const okId = id => typeof id === 'string' && ids.has(id);
    const tr = data.translations && typeof data.translations === 'object' ? data.translations : null;
    const applyTr = overwrite => {
      let n = 0;
      if (tr) for (const [k, v] of Object.entries(tr)) if (okId(k) && v && (overwrite || !lesson.translations[k])) { lesson.translations[k] = String(v); n++; }
      return n;
    };
    if (Object.keys(data).every(k => k === 'translations')) {   // 只有翻譯：直接更新字幕
      const n = applyTr(true); changed();
      return { filled: 0, added: 0, missing: [], qn: 0, tr: n, onlyTr: true };
    }
    if (replace) {
      lesson.translations = {};
      lesson.targets = []; lesson.gist.questions = []; lesson.warmup.keywords = [];
      lesson.key_sentences = []; lesson.rewrite_sentence = null; lesson.excluded_sentences = [];
    }
    // 不考的句子先處理，詞塊才不會選到它們
    if (Array.isArray(data.excluded_sentences) && !lesson.excluded_sentences.length) lesson.excluded_sentences = data.excluded_sentences.filter(okId);
    if (data.title && (replace || !lesson.title.trim() || lesson.title === T.title)) lesson.title = String(data.title);
    let filled = 0, added = 0; const missing = [];
    const fill = (dst, src) => {
      for (const k of ['pos', 'zh', 'en_def', 'role_in_joke', 'example_new', 'register']) if (src[k] && !String(dst[k] || '').trim()) dst[k] = String(src[k]);
      if (Array.isArray(src.collocations)) src.collocations.slice(0, 3).forEach((c, i) => { if (!dst.collocations[i]) dst.collocations[i] = String(c); });
      if (Array.isArray(src.ccq)) src.ccq.slice(0, 2).forEach((c, i) => { if (c && c.q && !dst.ccq[i].q.trim()) dst.ccq[i] = { q: String(c.q), answer: c.answer === true || c.answer === 'true' }; });
      if (!['slang', 'informal', 'neutral'].includes(dst.register)) dst.register = 'informal';
      if (src.lemma && String(src.lemma).trim()) dst.lemma = String(src.lemma).trim();
      if (!dst.lemma) dst.lemma = Levels.lemma(dst.text);
    };
    for (const src of data.targets || []) {
      if (!src || !src.text) continue;
      let t = lesson.targets.find(x => x.text.split(/\s+/).map(norm).join(' ') === String(src.text).split(/\s+/).map(norm).join(' '));
      if (t) { fill(t, src); filled++; continue; }
      const loc = locate(String(src.text), src.sentence);
      if (!loc) { missing.push(src.text); continue; }
      if (lesson.targets.some(x => x.sentence === loc.sid && !(loc.b < x.word_range[0] || loc.a > x.word_range[1]))) { missing.push(src.text + '（重疊）'); continue; }
      t = { id: newTargetId(), text: selText(loc.sid, loc.a, loc.b), sentence: loc.sid, word_range: [loc.a, loc.b], pos: '', zh: '', en_def: '',
        collocations: ['', '', ''], register: '', role_in_joke: '', ccq: [{ q: '', answer: true }, { q: '', answer: false }], example_new: '' };
      fill(t, src); lesson.targets.push(t); added++;
    }
    sortTargets();
    if (Array.isArray(data.warmup_keywords) && !lesson.warmup.keywords.length) lesson.warmup.keywords = data.warmup_keywords.slice(0, 5).map(String);
    if (data.warmup_prompt && (replace || !lesson.warmup.prompt.trim() || /^Look at the title/.test(lesson.warmup.prompt))) lesson.warmup.prompt = String(data.warmup_prompt);
    const mkQ = (q, after) => ({ q: String(q.q), options: q.options.map(String), answer: Math.max(0, Math.min(+q.answer || 0, q.options.length - 1)), after: okId(after) ? after : null });
    let qn = 0;
    if (!lesson.gist.questions.length) {
      const qs = [];
      for (const seg of Array.isArray(data.segments) ? data.segments : [])
        for (const q of (seg && seg.questions) || []) if (q && q.q && Array.isArray(q.options) && q.options.length >= 2) qs.push(mkQ(q, seg.after));
      for (const q of Array.isArray(data.gist_questions) ? data.gist_questions : []) if (q && q.q && Array.isArray(q.options)) qs.push(mkQ(q, q.after));
      const order = Object.fromEntries(T.sentences.map((s, i) => [s.id, i]));
      qs.sort((x, y) => (x.after ? order[x.after] : 1e9) - (y.after ? order[y.after] : 1e9));
      lesson.gist.questions = qs; qn = qs.length;
    }
    if (Array.isArray(data.key_sentences) && !lesson.key_sentences.length) lesson.key_sentences = data.key_sentences.filter(okId).sort();
    if (okId(data.rewrite_sentence) && !lesson.rewrite_sentence) lesson.rewrite_sentence = data.rewrite_sentence;
    const trn = applyTr(replace);
    changed();
    return { filled, added, missing, qn, tr: trn };
  }
  function secAI() {
    const pre = h('pre', { class: 'prompt hidden' });
    const paste = h('textarea', { rows: 5, class: 'en', placeholder: '把 Claude 回傳的 JSON 貼在這裡' });
    const msg = h('p', { class: 'small', id: 'aimsg' });
    const hasContent = lesson.targets.length || lesson.gist.questions.length;
    const apply = replace => {
      if (!paste.value.trim()) { SV.toast('請先貼上 Claude 回傳的 JSON'); return; }
      if (replace && hasContent && !confirm('要用 AI 的結果取代目前所有的詞塊、題目和設定嗎？')) return;
      const r = applyAI(paste.value, replace);
      const m = $('#aimsg');
      if (r.error) { m.className = 'small warn'; m.textContent = r.error; return; }
      m.className = 'small ' + (r.missing.length ? 'warn' : 'okmsg');
      m.textContent = r.onlyTr ? `完成：更新了 ${r.tr} 句中文字幕。` : `完成：新增 ${r.added} 個詞塊、補齊 ${r.filled} 個、${r.qn} 題分段理解題、${r.tr} 句中文字幕。請逐項檢查下面的內容。` + (r.missing.length ? ` 這些詞塊在逐字稿找不到，已略過：${r.missing.join('、')}` : '');
      SV.toast('已套用，請檢查內容');
    };
    return h('div', { class: 'card', style: 'border:3px solid var(--accent)' }, h('h2', {}, '🤖 請 AI 設計整課'),
      h('p', { class: 'small' }, 'AI 會依照大考中心詞彙表（優先第三、四級）和影片主題選詞塊、寫字卡，把影片分段並在每段後面出理解題，也會選好重點句，並翻好中文字幕。你只要檢查、修改。已經設計好的課程只想加中文字幕，就按「只要中文字幕」。'),
      h('ol', { class: 'small' },
        h('li', {}, '按「複製提示詞」，打開 claude.ai 開一個新對話，貼上送出。'),
        h('li', {}, '把 Claude 回傳的整段 JSON 複製，貼到下面的框裡。'),
        h('li', {}, '按「套用」，再逐項檢查。')),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: async () => {
        const p = buildPrompt(); pre.textContent = p; pre.classList.remove('hidden');
        try { await navigator.clipboard.writeText(p); SV.toast('提示詞已複製，請貼到 claude.ai'); } catch (e) { SV.toast('無法自動複製，請手動選取下方文字'); }
      } }, '📋 複製提示詞'),
        h('button', { title: '課程已經設計好，只想補上中文字幕時用這個', onclick: async () => {
          const p = buildTranslatePrompt(); pre.textContent = p; pre.classList.remove('hidden');
          try { await navigator.clipboard.writeText(p); SV.toast('翻譯提示詞已複製，請貼到 claude.ai'); } catch (e) { SV.toast('無法自動複製，請手動選取下方文字'); }
        } }, '📋 只要中文字幕'),
        h('a', { class: 'btn', href: 'https://claude.ai/new', target: '_blank', rel: 'noopener' }, '打開 claude.ai ↗')),
      pre, paste,
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => apply(true) }, hasContent ? '套用（取代目前內容）' : '套用'),
        hasContent ? h('button', { onclick: () => apply(false) }, '只補空白的部分') : null),
      msg);
  }

  /* ---------- 檢查與匯出 ---------- */
  function problems() {
    const w = [];
    const n = lesson.targets.length;
    if (!/^[\w-]+$/.test(lesson.id || '')) w.push('課程代號只能用英文、數字、- 和 _');
    if (!lesson.title.trim()) w.push('還沒有課程標題');
    if (n < 8 || n > 12) w.push(`目標詞塊有 ${n} 個（建議 8–12 個）`);
    const kw = lesson.warmup.keywords.length;
    if (kw < 3 || kw > 5) w.push(`暖身關鍵字有 ${kw} 個（建議 3–5 個）`);
    if (!lesson.gist.questions.length) w.push('還沒有分段理解題');
    lesson.gist.questions.forEach((q, i) => { if (!q.q.trim() || q.options.length < 2) w.push(`理解題第 ${i + 1} 題沒有題目或選項不足`); });
    const inc = lesson.targets.filter(incomplete).map(t => t.text);
    if (inc.length) w.push(`這些詞塊欄位沒填完：${inc.join('、')}`);
    if (!lesson.key_sentences.length) w.push('沒有選 ★ 重點句（B 級聽打會改用有目標詞的句子）');
    const noZh = lessonSentences().filter(s => !lesson.translations[s.id]).length;
    if (noZh) w.push(`有 ${noZh} 句還沒有中文字幕（學生選中文字幕時會空白；可以按「📋 只要中文字幕」請 AI 翻譯）`);
    const ex = new Set(lesson.excluded_sentences);
    const bad = lesson.targets.filter(t => ex.has(t.sentence)).map(t => t.text);
    if (bad.length) w.push(`這些詞塊在「不考」的句子裡，學生看不到：${bad.join('、')}`);
    return w;
  }
  function cleanLesson() {
    return {
      schema: 1, id: lesson.id, transcript: T.id, title: lesson.title, range: lesson.range,
      warmup: lesson.warmup, gist: lesson.gist, key_sentences: lesson.key_sentences, rewrite_sentence: lesson.rewrite_sentence,
      excluded_sentences: lesson.excluded_sentences,
      translations: Object.fromEntries(lessonSentences().filter(s => lesson.translations[s.id]).map(s => [s.id, lesson.translations[s.id]])),
      targets: lesson.targets.map(t => ({ ...t, collocations: t.collocations.filter(c => c.trim()) })),
    };
  }
  function packageNow() {
    return SV.lessonToPackage(cleanLesson(), T, { name: P.videoName, size: P.videoSize });
  }
  function exportLesson() {
    if (!/^[\w-]+$/.test(lesson.id || '')) { SV.toast('課程代號只能用英文、數字、- 和 _'); return; }
    SV.download(`${lesson.id}.lesson.json`, JSON.stringify(packageNow()));
  }
  async function tryAsStudent() {
    const pkg = packageNow();
    await Store.put('lessons', pkg.lesson.id, pkg);
    await Store.putVideo('lesson:' + pkg.lesson.id, await Store.get('videos', 'proj:' + P.id));
    window.open('index.html#lesson=' + encodeURIComponent(pkg.lesson.id), '_blank');
  }
  function secExport() {
    const list = problems();
    return h('div', { class: 'card' }, h('h2', {}, '⑥ 檢查與匯出'),
      list.length ? h('ul', { class: 'small warn' }, list.map(x => h('li', {}, x))) : h('p', { class: 'okmsg' }, '✓ 都設定好了'),
      h('div', { class: 'row' },
        h('button', { class: 'primary big', onclick: exportLesson }, '⬇ 下載課程檔'),
        h('button', { onclick: tryAsStudent }, '👀 用學生模式試用'),
        h('button', { class: 'ghost', onclick: () => drawSide() }, '重新檢查')),
      h('p', { class: 'small' }, `把「${lesson.id}.lesson.json」和影片檔「${P.videoName}」一起傳給學生（LINE 請用「檔案」傳影片，不要用相簿傳，才不會被壓縮），學生在網站首頁按「匯入課程」選這兩個檔案即可。`),
      h('p', { class: 'small muted' }, '備課內容會自動存在這台電腦的瀏覽器裡。'));
  }

  renderHome();
})();
