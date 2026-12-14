/* 學生模式：依任務循環分 7 步 */
'use strict';
(() => {
  const { h, $ } = SV;
  const S = SV.loadState();
  const save = () => SV.saveState(S);
  const app = $('#app');

  const STEPS = [
    { name: '暖身預測', video: false },
    { name: '聽大意', video: true },
    { name: '聽打', video: true, noCaption: true },
    { name: '注意單字', video: true },
    { name: '記錄', video: false },
    { name: '產出', video: true, noCaption: true },
    { name: '自評與結果', video: false },
  ];
  const LEVELS = {
    A: { name: 'A 級：詞塊挖空', desc: '只聽打目標詞塊，其他字都給你。' },
    B: { name: 'B 級：重點句', desc: '整句重點句都要聽打。' },
    C: { name: 'C 級：全文聽打', desc: '每一句都完整聽打。' },
  };

  let D = null, L = null, player = null, videoEl = null, captionEl = null;
  let spaceAction = null;
  SV.onSpace(() => spaceAction && spaceAction());

  function showWho() {
    const st = S.student;
    $('#who').textContent = st.name ? `${st.class ? st.class + ' ' : ''}${st.seat ? st.seat + '號 ' : ''}${st.name}` : '';
  }

  /* ================= 首頁：學生資料＋匯入＋選課 ================= */
  function filePicker(accept, multiple, onFiles) {
    const inp = h('input', { type: 'file', accept, multiple, class: 'hidden', onchange: async e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) await onFiles(f); } });
    document.body.append(inp);
    return inp;
  }
  async function doImport(files) {
    const box = $('#importMsg');
    if (box) box.replaceChildren(h('p', { class: 'muted' }, '匯入中…（影片比較大，請稍等）'));
    let msgs;
    try { msgs = await SV.importFiles(files); }
    catch (e) { msgs = ['✗ 匯入失敗：' + (e.message || e) + '（可能是裝置空間不足）']; }
    await renderHome();
    const box2 = $('#importMsg');
    if (box2) box2.replaceChildren(...msgs.map(m => h('p', { class: m.startsWith('✓') ? 'okmsg' : 'warn' }, m)));
  }
  async function loadDemo() {
    SV.toast('下載範例中…');
    try {
      const [j, v] = await Promise.all([fetch('demo/demo.lesson.json').then(r => r.blob()), fetch('demo/demo.mp4').then(r => r.blob())]);
      await doImport([new File([j], 'demo.lesson.json', { type: 'application/json' }), new File([v], 'demo.mp4', { type: 'video/mp4' })]);
    } catch (e) { SV.toast('範例下載失敗，請確認有網路'); }
  }

  async function renderHome() {
    spaceAction = null;
    let pkgs = [];
    try { pkgs = await Store.all('lessons'); }
    catch (e) { app.replaceChildren(h('div', { class: 'card warn' }, '無法使用裝置儲存空間：' + e.message)); return; }
    const vkeys = new Set(await Store.keys('videos'));
    const st = S.student;
    const field = (k, label, ph) => h('label', { class: 'field' }, h('span', {}, label),
      h('input', { value: st[k], placeholder: ph, oninput: e => { st[k] = e.target.value.trim(); save(); showWho(); } }));
    const importInput = filePicker('.json,application/json,video/*,.mp4,.mov,.m4v', true, doImport);
    pkgs.sort((x, y) => String(y.exportedAt || '').localeCompare(String(x.exportedAt || '')));
    const lessons = pkgs.map(p => {
      const l = p.lesson, P = S.lessons[l.id];
      const hasVideo = vkeys.has('lesson:' + l.id);
      const status = P ? (P.completedAt ? '✅ 已完成' : `進行到第 ${(P.step || 0) + 1} 步`) : '尚未開始';
      const vpick = filePicker('video/*,.mp4,.mov,.m4v', false, async ([f]) => {
        try { await Store.putVideo('lesson:' + l.id, f); Store.persist(); SV.toast('影片已加入'); } catch (e) { SV.toast('儲存失敗：裝置空間可能不足'); }
        renderHome();
      });
      return h('div', { class: 'card row' },
        h('div', { class: 'grow' }, h('h3', { class: 'en' }, l.title),
          h('div', { class: 'small muted' }, `${(l.targets || []).length} 個目標詞塊・${status}`),
          hasVideo ? null : h('div', { class: 'small warn' }, `還缺影片（${(p.video || {}).name || '請向老師要影片檔'}）`)),
        hasVideo ? h('button', { class: 'primary big', onclick: () => openLesson(l.id) }, P ? '繼續' : '開始')
          : h('button', { class: 'primary', onclick: () => vpick.click() }, '🎬 選擇影片'),
        h('button', { class: 'ghost', title: '從這台裝置移除這課（你的作答紀錄與詞彙本會保留）', onclick: async () => {
          if (!confirm(`從這台裝置移除「${l.title}」？\n（作答紀錄和詞彙本會保留，之後重新匯入就能繼續）`)) return;
          await Store.del('lessons', l.id); await Store.delVideo('lesson:' + l.id); renderHome();
        } }, '移除'));
    });
    app.replaceChildren(
      h('h1', {}, '選一部影片開始練習'),
      h('div', { class: 'card' }, h('h2', {}, '我的資料'), h('p', { class: 'small muted' }, '只存在這台裝置的瀏覽器裡，匯出成績時會用到。'),
        h('div', { class: 'grid2' }, field('name', '姓名', '王小明'), h('div', { class: 'row' },
          h('div', { class: 'grow' }, field('class', '班級', '301')), h('div', { class: 'grow' }, field('seat', '座號', '12'))))),
      ...(lessons.length ? lessons : [h('p', { class: 'empty' }, '這台裝置上還沒有課程。請按下面的「匯入課程」。')]),
      h('div', { class: 'card' }, h('h2', {}, '📥 匯入課程'),
        h('p', {}, '把老師給的「課程檔（.json）」和「影片檔」一起選起來（可以一次選兩個），只要匯入一次就會存在這台裝置上。'),
        h('div', { class: 'row' },
          h('button', { class: 'primary big', onclick: () => importInput.click() }, '📥 選擇檔案匯入'),
          h('button', { class: 'ghost', onclick: loadDemo }, '試用範例課程')),
        h('div', { id: 'importMsg' }),
        h('p', { class: 'small muted' }, 'iPad / iPhone 建議：Safari 按「分享」→「加入主畫面」，從主畫面打開，資料比較不會被系統清掉。')),
      h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => SV.exportStudentCSV(S) }, '⬇ 匯出我的成績（CSV）')),
    );
  }

  async function openLesson(id) {
    app.replaceChildren(h('p', { class: 'empty' }, '載入課程…'));
    try { D = await SV.loadLesson(id); }
    catch (e) { app.replaceChildren(h('div', { class: 'card warn' }, e.message), h('button', { onclick: renderHome }, '← 回首頁')); return; }
    if (!D.video) { SV.toast('這課還缺影片，請先選擇影片'); renderHome(); return; }
    L = S.lessons[id] = S.lessons[id] || { step: 0, maxStep: 0, dictation: {}, dictIdx: {}, notice: {}, production: {}, self: {}, gist: {} };
    L.title = D.lesson.title;
    save();
    history.replaceState(null, '', '#lesson=' + encodeURIComponent(id));
    renderLessonShell();
  }

  /* ================= 課程外框 ================= */
  function renderLessonShell() {
    if (!S.settings.subs) { S.settings.subs = S.settings.subtitles ? 'en' : 'off'; save(); }
    videoEl = h('video', { src: D.video, preload: 'auto', playsinline: true, controls: true });
    videoEl.addEventListener('play', () => {   // 影片捲出畫面時，播放就捲回來
      const bar = document.getElementById('lessonbar'), top = bar ? bar.getBoundingClientRect().bottom : 0;
      const r = videoEl.getBoundingClientRect();
      if (r.top < top - 4 || r.bottom > innerHeight + 4) scrollBy({ top: r.top - top - 6, behavior: 'smooth' });
    });
    videoEl.addEventListener('error', () => SV.toast('影片無法播放：請確認是 mp4 檔，或重新選擇影片'));
    captionEl = h('div', { class: 'caption', 'aria-live': 'off' });
    player = new SV.ClipPlayer(videoEl);
    player.rate = S.settings.rate;
    player.onTime(updateCaption);
    const wrap = h('div', { class: 'video-wrap', id: 'videoWrap' }, videoEl, captionEl);
    const fsOK = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    if (fsOK) wrap.append(h('button', { class: 'fs-btn', title: '全螢幕（字幕也會顯示）', 'aria-label': '全螢幕', onclick: () => {
      const d = document;
      if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else (wrap.requestFullscreen || wrap.webkitRequestFullscreen).call(wrap);
    } }, '⛶'));

    app.replaceChildren(
      h('div', { class: 'lessonbar', id: 'lessonbar' },
        h('button', { class: 'ghost icon', title: '回課程列表', 'aria-label': '回課程列表', onclick: () => { player.stop(); history.replaceState(null, '', location.pathname); renderHome(); } }, '←'),
        h('span', { class: 'lb-title en', title: D.lesson.title }, D.lesson.title),
        h('nav', { class: 'dots', id: 'steps', 'aria-label': '步驟' }),
        h('div', { class: 'settings', id: 'settings' })),
      h('div', { class: 'sticky-video', id: 'videoPanel' }, wrap),
      h('section', { id: 'step' }),
      h('div', { class: 'nav-bottom' },
        h('button', { class: 'ghost', id: 'prevStep', onclick: () => goStep(L.step - 1) }, '← 上一步'),
        h('button', { class: 'primary big', id: 'nextStep', onclick: () => goStep(L.step + 1) }, '下一步 →')),
    );
    renderSettings();
    goStep(L.step || 0);
  }

  const SUBS = [['off', '關'], ['en', '英文'], ['zh', '中文'], ['both', '中英']];
  function renderSettings() {
    const st = S.settings;
    const noCap = STEPS[L.step]?.noCaption;
    const hasZh = D.lesson.translations && Object.keys(D.lesson.translations).length > 0;
    const subSel = h('select', { 'aria-label': '字幕', title: noCap ? '聽打時不會顯示英文字幕' : '字幕',
      onchange: e => { st.subs = e.target.value; save(); updateCaption(); } },
      SUBS.filter(([v]) => hasZh || v === 'off' || v === 'en').map(([v, l]) => h('option', { value: v, selected: st.subs === v }, l)));
    const rateSel = h('select', { 'aria-label': '播放速度', onchange: e => setRate(+e.target.value) },
      [0.75, 1].map(r => h('option', { value: r, selected: st.rate === r }, r + 'x')));
    $('#settings').replaceChildren(...[
      h('label', { class: 'mini' }, '字幕', subSel),
      h('label', { class: 'mini' }, '速度', rateSel),
      h('button', { class: 'mini-btn', 'aria-pressed': String(!!st.hints), title: '聽打 A 級的字數與首字母提示', onclick: () => { st.hints = !st.hints; save(); renderSettings(); renderStep(); } }, st.hints ? '提示 開' : '提示 關'),
      noCap && (st.subs === 'en' || st.subs === 'both') ? h('span', { class: 'small muted' }, '這步不顯示英文字幕') : null,
    ].filter(Boolean));
  }
  function setRate(r) { S.settings.rate = r; player.rate = r; save(); }

  function updateCaption() {
    if (!captionEl) return;
    const mode = S.settings.subs || 'off';
    const noCap = STEPS[L.step].noCaption;
    const t = videoEl.currentTime;
    const s = mode === 'off' ? null : D.transcript.sentences.find(s => t >= s.start - 0.1 && t <= s.end + 0.3);
    if (!s || !D.sentences.includes(s)) { captionEl.replaceChildren(); return; }
    const zh = (D.lesson.translations || {})[s.id];
    const showEn = (mode === 'en' || mode === 'both') && !noCap;
    const showZh = (mode === 'zh' || mode === 'both') && zh;
    if (captionEl.dataset.k === `${s.id}|${showEn}|${!!showZh}`) return;
    captionEl.dataset.k = `${s.id}|${showEn}|${!!showZh}`;
    captionEl.replaceChildren(...[showEn ? h('div', { class: 'cap-en en' }, s.text) : null, showZh ? h('div', { class: 'cap-zh' }, zh) : null].filter(Boolean));
  }

  function goStep(i) {
    if (i < 0 || i >= STEPS.length) return;
    player.stop();
    L.step = i; L.maxStep = Math.max(L.maxStep || 0, i); save();
    $('#steps').replaceChildren(...STEPS.map((s, k) => h('button', {
      class: k === i ? 'current' : k <= L.maxStep ? 'done' : '', 'aria-current': k === i ? 'step' : null,
      title: `${k + 1}. ${s.name}`, 'aria-label': `第 ${k + 1} 步：${s.name}`, onclick: () => goStep(k),
    }, k === i ? `${k + 1} ${s.name}` : String(k + 1))));
    if (captionEl) delete captionEl.dataset.k;
    $('#videoPanel').classList.toggle('hidden', !STEPS[i].video);
    $('#prevStep').disabled = i === 0;
    $('#nextStep').classList.toggle('hidden', i === STEPS.length - 1);
    renderSettings(); updateCaption();
    renderStep();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function renderStep() {
    spaceAction = null;
    const box = $('#step');
    box.replaceChildren();
    [stepWarmup, stepGist, stepDictation, stepNotice, stepRecord, stepProduction, stepResults][L.step](box);
  }

  /* ---------- 共用元件 ---------- */
  const playBtn = (label, fn, primary = true) => h('button', { class: primary ? 'primary' : '', onclick: fn }, '▶ ', label);
  function sentenceWithHighlight(s, ranges) {
    const out = h('span', { class: 'en' });
    s.words.forEach((w, i) => {
      const inR = ranges.some(([a, b]) => i >= a && i <= b);
      out.append(inR ? h('span', { class: 'hl' }, w.w) : w.w, ' ');
    });
    return out;
  }
  function prevSentence(s) {
    const all = D.transcript.sentences, i = all.indexOf(s);
    return i > 0 ? all[i - 1] : s;
  }

  /* ================= 1 暖身預測 ================= */
  function stepWarmup(box) {
    const w = D.lesson.warmup || {};
    const thumb = D.transcript.thumbnail;
    box.append(h('div', { class: 'card' },
      h('h2', {}, '1. 暖身預測'),
      h('p', {}, '先別看影片！看看標題、截圖和關鍵字，猜猜這個段子在講什麼。'),
      h('div', { class: 'grid2' },
        thumb ? h('img', { class: 'thumb', src: thumb, alt: '影片截圖' }) : h('div', { class: 'empty' }, '（沒有截圖）'),
        h('div', {},
          h('h3', { class: 'en' }, D.lesson.title),
          h('p', { class: 'small muted' }, '關鍵字'),
          h('div', { class: 'chips en' }, (w.keywords || []).map(k => h('span', { class: 'chip big' }, k))),
          w.prompt ? h('p', { class: 'en' }, w.prompt) : null)),
      h('label', { class: 'field' }, h('span', {}, '我的預測（一句就好，中英文都可以）'),
        h('textarea', { class: 'en', value: L.prediction || '', placeholder: 'I think this joke is about…', oninput: e => { L.prediction = e.target.value; save(); } })),
    ));
  }

  /* ================= 2 聽大意（分段播放、每段後作答） ================= */
  function gistSegments() {
    const qs = (D.lesson.gist || {}).questions || [];
    const order = Object.fromEntries(D.sentences.map((s, i) => [s.id, i]));
    const afters = [...new Set(qs.filter(q => q.after && order[q.after] != null).map(q => q.after))].sort((x, y) => order[x] - order[y]);
    const segs = [];
    let from = 0;
    for (const id of afters) {
      const to = order[id];
      segs.push({ start: D.sentences[from].start, end: D.sentences[to].end, qi: qs.map((q, i) => q.after === id ? i : -1).filter(i => i >= 0) });
      from = to + 1;
    }
    const rest = qs.map((q, i) => (!q.after || order[q.after] == null) ? i : -1).filter(i => i >= 0);
    if (from < D.sentences.length) segs.push({ start: D.sentences[from].start, end: D.sentences[D.sentences.length - 1].end, qi: [] });
    if (rest.length) {
      if (segs.length && !segs[segs.length - 1].qi.length) segs[segs.length - 1].qi = rest;
      else segs.push({ start: D.sentences[0].start, end: D.sentences[D.sentences.length - 1].end, qi: rest, whole: true });
    }
    if (!segs.length) segs.push({ start: D.sentences[0].start, end: D.sentences[D.sentences.length - 1].end, qi: [] });
    return { qs, segs };
  }
  function stepGist(box) {
    const { qs, segs } = gistSegments();
    const G = L.gist = L.gist || {};
    G.answers = G.answers || []; G.checkedQ = G.checkedQ || {};
    G.seg = Math.min(G.seg || 0, segs.length - 1);
    const head = h('div', { class: 'card' },
      h('h2', {}, '2. 聽大意'),
      h('p', {}, segs.length > 1 ? `影片分成 ${segs.length} 段，每看完一段就回答那一段的問題。先不要開字幕，聽不懂每個字沒關係。` : '完整看一次，先不要開字幕。只要抓大意，聽不懂每個字沒關係。'),
      h('div', { class: 'chips' }, segs.map((sg, k) => {
        const done = sg.qi.length ? sg.qi.every(i => G.checkedQ[i]) : k < G.seg;
        return h('button', { class: 'chip' + (done ? ' ok' : ''), 'aria-current': k === G.seg ? 'step' : null, style: k === G.seg ? 'border-color:var(--accent);font-weight:700' : '',
          onclick: () => { G.seg = k; save(); player.stop(); draw(); } }, `${done ? '✓ ' : ''}第 ${k + 1} 段`);
      })));
    const area = h('div', { class: 'card' });
    box.append(head, area);
    const draw = () => {
      head.querySelectorAll('.chips button').forEach((b, k) => { b.style.cssText = k === G.seg ? 'border-color:var(--accent);font-weight:700' : ''; });
      const sg = segs[G.seg];
      const play = () => player.play(sg.start, sg.end);
      spaceAction = () => (videoEl.paused ? play() : player.stop());
      const parts = [
        h('div', { class: 'row' }, h('b', {}, sg.whole ? '整段影片' : `第 ${G.seg + 1} / ${segs.length} 段`),
          h('span', { class: 'small muted' }, `${Math.floor(sg.start / 60)}:${String(Math.floor(sg.start % 60)).padStart(2, '0')}–${Math.floor(sg.end / 60)}:${String(Math.floor(sg.end % 60)).padStart(2, '0')}`),
          h('span', { class: 'grow' }), playBtn(sg.whole ? '播放整段' : '播放這一段', play), h('button', { class: 'ghost', onclick: () => player.stop() }, '⏸ 停止')),
      ];
      sg.qi.forEach((qi, n) => {
        const q = qs[qi], chosen = G.answers[qi], checked = !!G.checkedQ[qi];
        parts.push(h('p', { class: 'en', style: 'margin-top:1rem' }, h('b', {}, `Q${n + 1}. `), q.q),
          h('div', { class: 'choice en', role: 'group' }, q.options.map((o, oi) => {
            let cls = '';
            if (checked) cls = oi === q.answer && chosen === oi ? 'right' : chosen === oi ? 'wrongpick' : '';
            return h('button', { class: cls, 'aria-pressed': String(chosen === oi), disabled: checked,
              onclick: () => { G.answers[qi] = oi; save(); draw(); } }, String.fromCharCode(65 + oi) + '. ' + o);
          })));
        if (checked) parts.push(h('p', { class: 'small ' + (chosen === q.answer ? 'okmsg' : 'warn') }, chosen === q.answer ? '✓ 答對了' : `✗ 正確答案是 ${String.fromCharCode(65 + q.answer)}`));
      });
      const allChosen = sg.qi.every(i => G.answers[i] != null), allChecked = sg.qi.every(i => G.checkedQ[i]);
      const nav = [];
      if (sg.qi.length && !allChecked) nav.push(h('button', { class: 'primary', disabled: !allChosen, onclick: () => { sg.qi.forEach(i => { G.checkedQ[i] = true; }); score(); save(); renderStep(); } }, '對答案'),
        allChosen ? null : h('span', { class: 'small muted' }, '每題都選好才能對答案'));
      if (!sg.qi.length || allChecked) {
        if (G.seg < segs.length - 1) nav.push(h('button', { class: 'primary', onclick: () => { G.seg++; save(); player.stop(); draw(); player.play(segs[G.seg].start, segs[G.seg].end); } }, '下一段 ▶'));
        else nav.push(h('button', { class: 'primary', onclick: () => goStep(2) }, '全部看完，下一步 →'));
      }
      if (sg.qi.length && allChecked) nav.push(h('button', { class: 'ghost small', onclick: () => { sg.qi.forEach(i => { delete G.checkedQ[i]; delete G.answers[i]; }); score(); save(); renderStep(); } }, '這段重新作答'));
      parts.push(h('div', { class: 'row', style: 'margin-top:1rem' }, nav));
      if (G.seg === segs.length - 1) parts.push(h('p', { class: 'small muted' }, '💬 觀眾在哪裡笑、為什麼笑？老師會在課堂上和大家討論。'));
      area.replaceChildren(...parts);
    };
    const score = () => {
      const done = Object.keys(G.checkedQ).map(Number);
      G.score = done.length ? done.filter(i => G.answers[i] === qs[i].answer).length / done.length : null;
      G.checked = qs.length > 0 && qs.every((_, i) => G.checkedQ[i]);
    };
    draw();
  }

  /* ================= 3 聽打 ================= */
  function dictItems(level) {
    if (level === 'A') {
      const byS = {};
      for (const t of D.targets) (byS[t.sentence] = byS[t.sentence] || []).push(t);
      return D.sentences.filter(s => byS[s.id]).map(s => {
        const blanks = [];
        for (const t of byS[s.id].sort((a, b) => a.word_range[0] - b.word_range[0])) {
          if (blanks.length && t.word_range[0] <= blanks[blanks.length - 1].range[1]) continue;   // 重疊就略過
          const ws = s.words.slice(t.word_range[0], t.word_range[1] + 1).map(w => w.w);
          ws[0] = ws[0].replace(/^[^\w']+/, ''); ws[ws.length - 1] = ws[ws.length - 1].replace(/[^\w']+$/, '');
          blanks.push({ tid: t.id, range: t.word_range, answer: ws.join(' ') });
        }
        return { key: 'A:' + s.id, s, blanks };
      });
    }
    let list = D.sentences;
    if (level === 'B') {
      const keys = new Set(D.lesson.key_sentences || []);
      list = D.sentences.filter(s => keys.has(s.id));
      if (!list.length) { const ts = new Set(D.targets.map(t => t.sentence)); list = D.sentences.filter(s => ts.has(s.id)); }
    }
    return list.map(s => ({ key: level + ':' + s.id, s }));
  }

  function stepDictation(box) {
    L.level = L.level || 'A';
    L.dictIdx = L.dictIdx || {};
    box.append(h('div', { class: 'card' },
      h('h2', {}, '3. 聽打'),
      h('p', {}, '一次聽一句，可以重聽很多次、放慢速度。打完按「檢查」。'),
      h('div', { class: 'choice' }, Object.entries(LEVELS).map(([k, v]) =>
        h('button', { 'aria-pressed': String(L.level === k), title: v.desc, onclick: () => { L.level = k; save(); renderStep(); } }, v.name))),
      h('p', { class: 'small muted' }, LEVELS[L.level].desc),
      h('div', { class: 'legend' }, h('span', { class: 'w correct' }, '正確'), h('span', { class: 'w close' }, '接近（拼錯 1–2 字母）'),
        h('span', { class: 'w wrong' }, '錯誤'), h('span', { class: 'w missing' }, '漏掉'), h('span', { class: 'w extra' }, '多打')),
    ));
    const items = dictItems(L.level);
    if (!items.length) { box.append(h('p', { class: 'empty' }, '這個難度沒有題目。')); return; }
    let idx = Math.min(L.dictIdx[L.level] || 0, items.length - 1);
    const area = h('div', { class: 'card' });
    box.append(area);

    const drawItem = () => {
      L.dictIdx[L.level] = idx; save();
      const it = items[idx], s = it.s;
      const rec = L.dictation[it.key] = L.dictation[it.key] || { plays: 0 };
      const play = () => { rec.plays++; save(); player.play(s.start, s.end); playsEl.textContent = `已播放 ${rec.plays} 次`; };
      const playPrev = () => { rec.plays++; save(); player.play(prevSentence(s).start, s.end); playsEl.textContent = `已播放 ${rec.plays} 次`; };
      spaceAction = play;
      const playsEl = h('span', { class: 'small muted' }, `已播放 ${rec.plays} 次`);

      let inputs = [], body;
      if (it.blanks) {
        body = h('div', { class: 'dict-sentence en' });
        let i = 0;
        while (i < s.words.length) {
          const bi = it.blanks.findIndex(b => b.range[0] === i);
          if (bi >= 0) {
            const b = it.blanks[bi];
            const lead = s.words[i].w.match(/^[^\w']*/)[0];
            const trail = s.words[b.range[1]].w.match(/[^\w']*$/)[0];
            const hint = S.settings.hints ? b.answer.split(' ').map(w => w[0] + '_'.repeat(Math.max(0, w.length - 1))).join(' ') + `（${b.answer.split(' ').length} 字）` : '';
            const inp = h('input', { class: 'blank en', autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
              value: (rec.input || [])[bi] || '', placeholder: hint, 'aria-label': `第 ${bi + 1} 個空格`,
              size: Math.max(6, hint.length || b.answer.length + 2) });
            inp.addEventListener('input', () => { rec.input = inputs.map(x => x.value); save(); });
            inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); check(); } });
            inputs.push(inp);
            body.append(lead, inp, trail, ' ');
            i = b.range[1] + 1;
          } else { body.append(s.words[i].w + ' '); i++; }
        }
      } else {
        const ta = h('textarea', { class: 'en', rows: L.level === 'C' ? 3 : 2, autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
          value: rec.input || '', placeholder: '把聽到的句子打出來…', 'aria-label': '聽打' });
        ta.addEventListener('input', () => { rec.input = ta.value; save(); });
        inputs = [ta];
        body = ta;
      }
      const resultEl = h('div', {});
      const ansEl = h('div', {});

      function showResult() {
        if (!rec.checked) { resultEl.replaceChildren(); return; }
        let res;
        if (it.blanks) {
          // 把每個空格的比對結果接回整句，方便顯示與產生連音提醒
          const words = s.words.map(w => ({ text: w.w, status: 'given', typed: [] }));
          const extras = [];
          it.blanks.forEach((b, bi) => {
            const r = Compare.compare(b.answer, (rec.input || [])[bi] || '');
            r.words.forEach((W, k) => { words[b.range[0] + k].status = W.status; words[b.range[0] + k].typed = W.typed; });
            extras.push(...r.extras);
          });
          res = { words, extras };
          const frag = h('div', { class: 'result en' });
          words.forEach(W => frag.append(W.status === 'given' ? h('span', { class: 'muted' }, W.text) : Compare.render({ words: [W], extras: [] }), ' '));
          if (extras.length) frag.append(h('span', { class: 'w extra' }, '＋' + extras.join(' ')));
          resultEl.replaceChildren(frag);
          res.words.forEach(W => { if (W.status === 'given') W.status = 'correct'; });
        } else {
          res = Compare.compare(s.text, rec.input || '');
          resultEl.replaceChildren(h('div', { class: 'result en' }, Compare.render(res)));
        }
        const sc = rec.score;
        resultEl.append(h('p', {}, sc.correct === sc.total ? '🎉 全對！' : `正確 ${sc.correct}・接近 ${sc.close}・錯 ${sc.wrong}・漏 ${sc.missing}（共 ${sc.total} 字）`));
        const tips = Compare.speechTips(s.text, res);
        if (tips.length) resultEl.append(h('div', { class: 'tips' }, h('b', {}, '🗣 口語小提醒'), h('ul', {}, tips.map(t => h('li', { html: t })))));
      }
      function check() {
        if (it.blanks) {
          const sc = { total: 0, correct: 0, close: 0, wrong: 0, missing: 0, missedWords: [] };
          it.blanks.forEach((b, bi) => {
            const r = Compare.compare(b.answer, inputs[bi].value).score;
            for (const k of ['total', 'correct', 'close', 'wrong', 'missing']) sc[k] += r[k];
            sc.missedWords.push(...r.missedWords);
          });
          rec.score = sc; rec.input = inputs.map(x => x.value);
        } else {
          rec.input = inputs[0].value;
          rec.score = Compare.compare(s.text, rec.input).score;
        }
        rec.checked = true; rec.attempts = (rec.attempts || 0) + 1; save();
        showResult();
      }
      function reveal() {
        rec.hinted = true; save();
        ansEl.replaceChildren(h('div', { class: 'answer en' }, '答案：', it.blanks ? it.blanks.map(b => b.answer).join('  /  ') : s.text),
          h('p', { class: 'small muted' }, '（這題已記錄為「看過答案」）'));
      }

      area.replaceChildren(
        h('div', { class: 'row' }, h('b', {}, `第 ${idx + 1} / ${items.length} 題`), h('span', { class: 'grow' }), playsEl),
        h('div', { class: 'row', style: 'margin:.5rem 0' },
          playBtn('播放這句', play), h('button', { onclick: playPrev }, '⏪ 從前一句開始播'),
          h('span', { class: 'small muted' }, `速度 ${S.settings.rate}x（上方可調）`)),
        body,
        h('div', { class: 'row', style: 'margin-top:.6rem' },
          h('button', { class: 'primary', onclick: check }, '✓ 檢查'),
          h('button', { class: 'ghost', onclick: reveal }, '看答案')),
        resultEl, ansEl,
        h('div', { class: 'nav-bottom' },
          h('button', { class: 'ghost', disabled: idx === 0, onclick: () => { idx--; player.stop(); drawItem(); } }, '← 上一題'),
          idx < items.length - 1
            ? h('button', { class: 'primary', onclick: () => { idx++; player.stop(); drawItem(); } }, '下一題 →')
            : h('button', { class: 'primary', onclick: () => goStep(3) }, '聽打完成，下一步 →')),
      );
      showResult();
      if (rec.hinted) reveal();
    };
    drawItem();
  }

  /* ================= 4 注意單字 ================= */
  function stepNotice(box) {
    const T = D.targets;
    box.append(h('div', { class: 'card' }, h('h2', {}, '4. 注意單字'),
      h('p', {}, '先從句子猜意思，再回答兩個是非題確認，最後翻開字卡。')));
    if (!T.length) { box.append(h('p', { class: 'empty' }, '這課沒有目標詞。')); return; }
    L.noticeIdx = Math.min(L.noticeIdx || 0, T.length - 1);
    const area = h('div', { class: 'card' });
    box.append(area);

    const draw = () => {
      const t = T[L.noticeIdx], s = D.byId[t.sentence];
      const N = L.notice[t.id] = L.notice[t.id] || {};
      N.ccq = N.ccq || []; N.ccqOk = N.ccqOk || [];
      const playS = () => player.play(s.start, s.end);
      spaceAction = playS;
      const parts = [
        h('div', { class: 'row' }, h('b', {}, `第 ${L.noticeIdx + 1} / ${T.length} 個詞塊`), h('span', { class: 'grow' }), playBtn('播放原句', playS)),
        h('p', { class: 'dict-sentence' }, sentenceWithHighlight(s, [t.word_range])),
      ];
      // ① 猜意思
      const guessTa = h('textarea', { value: N.guess || '', placeholder: '我猜它的意思是…', disabled: !!N.guessed });
      parts.push(h('label', { class: 'field' }, h('span', {}, `① 猜猜看：「${t.text}」在這裡是什麼意思？（中文或英文都可以）`), guessTa));
      if (!N.guessed) {
        parts.push(h('div', { class: 'row' },
          h('button', { class: 'primary', onclick: () => { if (!guessTa.value.trim()) { SV.toast('先寫下你的猜測，或按「我想不到」'); return; } N.guess = guessTa.value.trim(); N.guessed = true; save(); draw(); } }, '送出猜測'),
          h('button', { class: 'ghost', onclick: () => { N.guess = '（想不到）'; N.guessed = true; save(); draw(); } }, '我想不到')));
      } else {
        // ② CCQ
        const ccq = t.ccq || [];
        parts.push(h('p', {}, h('b', {}, '② 想一想，回答 Yes 或 No：')));
        ccq.forEach((q, qi) => {
          const a = N.ccq[qi];
          parts.push(h('div', { class: 'ccq-row' }, h('span', { class: 'en' }, q.q),
            h('div', { class: 'choice' }, [true, false].map(v => h('button', {
              class: a == null ? '' : v === q.answer ? (a === v ? 'right' : '') : (a === v ? 'wrongpick' : ''),
              disabled: a != null,
              onclick: () => { N.ccq[qi] = v; N.ccqOk[qi] = v === q.answer; save(); draw(); },
            }, v ? 'Yes 是' : 'No 不是')))));
          if (a != null) parts.push(h('p', { class: 'small ' + (a === q.answer ? 'okmsg' : 'warn') }, a === q.answer ? '✓ 對！' : `✗ 答案是 ${q.answer ? 'Yes' : 'No'}`));
        });
        const allDone = ccq.every((_, i) => N.ccq[i] != null);
        // ③ 字卡
        if (N.flipped) parts.push(flashcard(t));
        else parts.push(h('div', { class: 'row' }, h('button', { class: allDone ? 'primary' : 'ghost', onclick: () => {
          if (!allDone) N.revealed = true;
          N.flipped = true; save(); draw();
        } }, allDone ? '③ 翻開字卡' : '直接看字卡（會記錄為「已提示」）')));
      }
      parts.push(h('div', { class: 'nav-bottom' },
        h('button', { class: 'ghost', disabled: L.noticeIdx === 0, onclick: () => { L.noticeIdx--; save(); player.stop(); draw(); } }, '← 上一個'),
        L.noticeIdx < T.length - 1
          ? h('button', { class: 'primary', onclick: () => { L.noticeIdx++; save(); player.stop(); draw(); } }, '下一個 →')
          : h('button', { class: 'primary', onclick: () => goStep(4) }, '全部看完，下一步 →')));
      area.replaceChildren(...parts);
    };
    draw();
  }

  function flashcard(t) {
    return h('div', { class: 'flashcard' },
      h('div', { class: 'head' }, h('span', { class: 'term en' }, t.text), h('span', { class: 'muted' }, t.pos || ''),
        t.register ? h('span', { class: 'reg ' + t.register }, t.register) : null,
        h('span', { class: 'grow' }),
        h('button', { onclick: () => player.play(t.start, t.end) }, '▶ 只聽詞塊'),
        h('button', { onclick: () => player.play(t.sentenceStart, t.sentenceEnd) }, '▶ 整句')),
      h('dl', {},
        h('dt', {}, '中文'), h('dd', {}, t.zh || '—'),
        h('dt', {}, '英文解釋'), h('dd', { class: 'en' }, t.en_def || '—'),
        h('dt', {}, '常見搭配'), h('dd', { class: 'en' }, (t.collocations || []).filter(Boolean).join('・') || '—'),
        h('dt', {}, '在段子裡'), h('dd', {}, t.role_in_joke || '—'),
        h('dt', {}, '換個情境'), h('dd', { class: 'en' }, t.example_new || '—')));
  }

  /* ================= 5 記錄 ================= */
  function stepRecord(box) {
    box.append(h('div', { class: 'card' }, h('h2', {}, '5. 記錄到我的詞彙本'),
      h('p', {}, '每個詞塊都要自己寫一句例句才能加入。寫跟自己生活有關的句子最好記！')));
    for (const t of D.targets) {
      const nid = D.lesson.id + ':' + t.id;
      const existing = S.notebook.find(n => n.id === nid);
      const ta = h('textarea', { class: 'en', rows: 2, value: existing ? existing.my_example : '', placeholder: t.example_new ? `例如：${t.example_new}` : '' });
      const status = h('p', { class: 'small' });
      const btn = h('button', { class: existing ? '' : 'primary' }, existing ? '更新例句' : '＋ 加入我的詞彙本');
      const check = () => {
        const v = ta.value.trim();
        btn.disabled = !v;
        status.className = 'small ' + (v && !SV.usesTarget(v, t.text) ? 'warn' : 'muted');
        status.textContent = !v ? '寫一句例句才能加入。' : SV.usesTarget(v, t.text) ? '✓ 句子裡有用到這個詞塊。' : `提醒：好像沒看到「${t.text}」（時態、人稱變化也可以）。`;
      };
      ta.addEventListener('input', check); check();
      btn.addEventListener('click', () => {
        const v = ta.value.trim(); if (!v) return;
        const cur = S.notebook.find(n => n.id === nid);
        if (cur) { cur.my_example = v; SV.toast('已更新例句'); }
        else {
          const today = SV.today();
          S.notebook.push({ id: nid, lesson: D.lesson.id, lessonTitle: D.lesson.title, target: t.id, text: t.text, zh: t.zh, pos: t.pos,
            en_def: t.en_def, collocations: t.collocations || [], register: t.register, example_new: t.example_new,
            sentence: t.sentenceText, video: null, start: t.start, end: t.end, sStart: t.sentenceStart, sEnd: t.sentenceEnd,
            my_example: v, addedAt: today, stage: 0, due: SV.nextDue(today, 0), history: [] });
          SV.toast(`已加入「${t.text}」`);
        }
        save(); btn.textContent = '更新例句'; btn.className = ''; badge.textContent = '✅ 已在詞彙本';
      });
      const badge = h('span', { class: 'okmsg small' }, existing ? '✅ 已在詞彙本' : '');
      box.append(h('div', { class: 'card' },
        h('div', { class: 'row' }, h('b', { class: 'en', style: 'font-size:1.2rem' }, t.text), h('span', { class: 'muted' }, t.zh || ''), h('span', { class: 'grow' }), badge),
        ta, status, btn));
    }
  }

  /* ================= 6 產出 ================= */
  function stepProduction(box) {
    const P = L.production = L.production || {};
    const s = D.byId[D.lesson.rewrite_sentence] || D.byId[(D.lesson.key_sentences || [])[0]] || (D.targets[0] && D.byId[D.targets[0].sentence]) || D.sentences[0];
    const play = () => player.play(s.start, s.end);
    spaceAction = play;

    // ① 改寫聽寫
    const c1 = h('div', { class: 'card' });
    const draw1 = () => {
      const ta = h('textarea', { class: 'en', rows: 2, value: P.dictated || '', placeholder: '先把這句聽打出來…', spellcheck: false,
        oninput: e => { P.dictated = e.target.value; save(); } });
      const parts = [h('h2', {}, '6. 產出'), h('h3', {}, '① 改寫聽寫'),
        h('p', {}, '先把這句聽打出來，再把它改寫成「關於你自己」的版本。'),
        h('div', { class: 'row' }, playBtn('播放', play), h('button', { onclick: () => player.play(prevSentence(s).start, s.end) }, '⏪ 從前一句開始播')),
        ta,
        h('div', { class: 'row', style: 'margin-top:.5rem' },
          h('button', { class: 'primary', onclick: () => { P.dictated = ta.value; P.checked = true; P.dictScore = Compare.compare(s.text, ta.value).score; save(); draw1(); } }, '✓ 檢查'),
          h('button', { class: 'ghost', onclick: () => { P.hinted = true; P.checked = true; save(); draw1(); } }, '看答案'))];
      if (P.checked) {
        const r = Compare.compare(s.text, P.dictated || '');
        parts.push(h('div', { class: 'result en' }, Compare.render(r)));
        if (P.hinted) parts.push(h('div', { class: 'answer en' }, '原句：', s.text));
        parts.push(h('label', { class: 'field' }, h('span', {}, '改寫成關於你自己的版本（保留句型，換掉內容）'),
          h('textarea', { class: 'en', rows: 2, value: P.rewrite || '', placeholder: 'e.g. I ended up on a date with my math teacher\'s son.',
            oninput: e => { P.rewrite = e.target.value; save(); } })));
      }
      c1.replaceChildren(...parts);
    };
    draw1();

    // ② 小段子
    const c2 = h('div', { class: 'card' });
    const chips = h('div', { class: 'chips en' });
    const info = h('p', { class: 'small' });
    const ta2 = h('textarea', { class: 'en', rows: 5, value: P.joke || '', placeholder: 'Write 2–4 sentences. Use at least 3 target phrases!' });
    const refresh = () => {
      P.joke = ta2.value;
      const used = D.targets.filter(t => SV.usesTarget(P.joke, t.text));
      P.targets_used = used.map(t => t.id); save();
      chips.replaceChildren(...D.targets.map(t => h('span', { class: 'chip' + (used.includes(t) ? ' ok' : '') }, (used.includes(t) ? '✓ ' : '') + t.text)));
      const n = (P.joke.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || []).filter(x => x.trim()).length;
      info.className = 'small ' + (used.length >= 3 && n >= 2 && n <= 4 ? 'okmsg' : 'muted');
      info.textContent = `已用 ${used.length} 個目標詞（至少 3 個）・${n} 句（2–4 句）` + (used.length >= 3 && n >= 2 && n <= 4 ? ' ✓ 達成！' : '');
    };
    ta2.addEventListener('input', refresh);
    c2.append(h('h3', {}, '② 寫你自己的小段子'),
      h('p', {}, '用至少 3 個目標詞塊寫 2–4 句的小段子。可以是真的、誇張的或完全虛構的，好笑最重要！'),
      chips, ta2, info);
    refresh();
    box.append(c1, c2);
  }

  /* ================= 7 自評與結果 ================= */
  function stepResults(box) {
    const sum = SV.summarizeLesson(L);
    const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
    const added = S.notebook.filter(n => n.lesson === D.lesson.id).length;
    box.append(h('div', { class: 'card' },
      h('h2', {}, '7. 自評與結果'),
      h('div', {},
        h('span', { class: 'stat' }, h('b', {}, pct(sum.accuracy)), '聽打正確率'),
        h('span', { class: 'stat' }, h('b', {}, sum.total), '聽打字數'),
        h('span', { class: 'stat' }, h('b', {}, pct((L.gist || {}).score)), '理解題正確率'),
        h('span', { class: 'stat' }, h('b', {}, pct(sum.ccqRate)), '是非題正確率'),
        h('span', { class: 'stat' }, h('b', {}, sum.hints), '看答案次數'),
        h('span', { class: 'stat' }, h('b', {}, `${added}/${D.targets.length}`), '加入詞彙本')),
      sum.total ? null : h('p', { class: 'small muted' }, '還沒有檢查過任何聽打題，所以沒有正確率。'),
      h('h3', {}, '最常錯的詞'),
      sum.topMissed.length ? h('div', { class: 'chips en' }, sum.topMissed.slice(0, 8).map(([w, n]) => h('span', { class: 'chip' }, `${w} ×${n}`)))
        : h('p', { class: 'muted' }, '沒有錯字，或還沒作答。'),
    ));
    const L2 = L.self = L.self || {};
    const opts = [['yes', '😀 yes'], ['soso', '🤔 so-so'], ['no', '😣 no']];
    const table = h('table', { class: 'self' }, h('thead', {}, h('tr', {}, h('th', {}, ''), opts.map(o => h('th', {}, o[1])))));
    const tbody = h('tbody');
    const drawTable = () => tbody.replaceChildren(...SV.SELF_ITEMS.map(([k, label]) => h('tr', {}, h('td', {}, label),
      opts.map(([v, l]) => h('td', {}, h('button', { 'aria-pressed': String(L2[k] === v), 'aria-label': `${label}：${l}`,
        onclick: () => { L2[k] = v; save(); drawTable(); } }, L2[k] === v ? '●' : '○'))))));
    drawTable(); table.append(tbody);
    const doneMsg = h('p', { class: 'okmsg' }, L.completedAt ? `已完成（${L.completedAt}）` : '');
    box.append(h('div', { class: 'card' }, h('h3', {}, '自我評量'), table,
      h('div', { class: 'row', style: 'margin-top:1rem' },
        h('button', { class: 'primary big', onclick: () => {
          if (SV.SELF_ITEMS.some(([k]) => !L2[k])) { SV.toast('三題自評都要勾選喔'); return; }
          L.completedAt = new Date().toLocaleString('zh-TW', { hour12: false }); save();
          doneMsg.textContent = `已完成（${L.completedAt}）`; SV.toast('完成！記得去詞彙本複習 🎉');
        } }, '✅ 完成這課'),
        h('button', { onclick: () => SV.exportStudentCSV(S) }, '⬇ 匯出成績 CSV（交給老師）'),
        h('a', { class: 'btn', href: 'review.html' }, '📒 前往詞彙本複習')),
      doneMsg));
  }

  /* ================= 啟動 ================= */
  showWho();
  (async () => {
    const m = location.hash.match(/lesson=([^&]+)/);
    if (m && await Store.get('lessons', decodeURIComponent(m[1])).catch(() => null)) return openLesson(decodeURIComponent(m[1]));
    renderHome();
  })();
})();
