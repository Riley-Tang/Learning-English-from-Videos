/* 詞彙本與間隔複習（第 1、3、7、14 天，題型輪替） */
'use strict';
(() => {
  const { h, $ } = SV;
  const S = SV.loadState();
  const save = () => SV.saveState(S);
  // 舊的詞彙本：詞塊改成字典形（動詞原形），原文另外保留
  if (S.notebook.some(n => n.surface == null)) {
    for (const n of S.notebook) if (n.surface == null) { n.surface = n.text; n.text = Levels.lemma(n.text) || n.text; }
    save();
  }
  const app = $('#app');
  const filter = { lesson: '', level: '', q: '' };
  const TYPES = ['listen', 'colloc', 'dictate', 'zh2en'];
  const TYPE_NAME = { listen: '聽片段選詞塊', colloc: '填詞塊', dictate: '聽打原句', zh2en: '看中文說英文' };

  const video = h('video', { preload: 'metadata', playsinline: true, controls: true });
  const player = new SV.ClipPlayer(video);
  const videoBox = h('div', { class: 'video-wrap hidden', style: 'max-width:640px;margin:0 auto 1rem' }, video);
  let spaceFn = null;
  SV.onSpace(() => spaceFn && spaceFn());
  async function setVideo(n) {
    const url = await Store.videoURL('lesson:' + n.lesson).catch(() => null);
    if (!url) { SV.toast('這課的影片已從裝置移除，請重新匯入課程'); return false; }
    if (video.getAttribute('src') !== url) video.setAttribute('src', url);
    return true;
  }
  async function playItem(n, whole = true) {
    videoBox.classList.remove('hidden');
    if (!(await setVideo(n))) return;
    player.rate = S.settings.rate || 1;
    return whole ? player.play(n.sStart, n.sEnd) : player.play(n.start, n.end);
  }
  const isDue = n => n.stage < SV.SRS_DAYS.length && n.due && n.due <= SV.today();
  const levelOf = n => n.stage === 0 ? 'new' : n.stage >= SV.SRS_DAYS.length ? 'known' : 'learning';

  /* ================= 詞彙本 ================= */
  function renderList() {
    spaceFn = null; player.stop(); videoBox.classList.add('hidden');
    const due = S.notebook.filter(isDue);
    const lessons = [...new Map(S.notebook.map(n => [n.lesson, n.lessonTitle || n.lesson])).entries()];
    const listBox = h('div', {});
    const drawItems = () => {
      const q = filter.q.toLowerCase();
      const items = S.notebook.filter(n => (!filter.lesson || n.lesson === filter.lesson) && (!filter.level || levelOf(n) === filter.level)
        && (!q || [n.text, n.zh, n.my_example].join(' ').toLowerCase().includes(q)));
      listBox.replaceChildren(...(items.length ? items.map(card) : [h('p', { class: 'empty' }, S.notebook.length ? '沒有符合條件的詞塊。' : '詞彙本還是空的。到「學生練習」第 3 步「注意單字」翻開字卡，把詞塊加進來吧！')]));
    };
    const card = n => h('div', { class: 'card' },
      h('div', { class: 'row' }, h('b', { class: 'en', style: 'font-size:1.25rem' }, n.text), h('span', {}, n.zh || ''),
        n.register ? h('span', { class: 'reg ' + n.register }, n.register) : null, h('span', { class: 'grow' }),
        h('span', { class: 'chip' + (n.stage >= SV.SRS_DAYS.length ? ' ok' : '') }, SV.SRS_LABEL[Math.min(n.stage, 4)]),
        h('span', { class: 'small muted' }, n.stage >= SV.SRS_DAYS.length ? '已完成 4 次複習' : `下次複習：${n.due}`)),
      n.my_example ? h('p', { class: 'en' }, '✍ ', n.my_example) : null,
      h('p', { class: 'small muted en' }, '🎬 ', n.sentence, n.collocations && n.collocations.length ? `　｜　${n.collocations.join('・')}` : ''),
      h('div', { class: 'row' },
        h('button', { onclick: () => playItem(n, false) }, '▶ 詞塊'), h('button', { onclick: () => playItem(n) }, '▶ 原句'),
        h('span', { class: 'grow' }), h('span', { class: 'small muted' }, n.lessonTitle || n.lesson),
        h('button', { class: 'danger', onclick: () => { if (confirm(`從詞彙本刪除「${n.text}」？`)) { S.notebook = S.notebook.filter(x => x !== n); save(); renderList(); } } }, '刪除')));
    const sel = (label, key, opts) => h('label', { class: 'field', style: 'margin:0' }, h('span', {}, label),
      h('select', { onchange: e => { filter[key] = e.target.value; drawItems(); } }, opts.map(([v, l]) => h('option', { value: v, selected: filter[key] === v }, l))));
    app.replaceChildren(
      h('h1', {}, '📒 我的詞彙本'),
      videoBox,
      h('div', { class: 'card' },
        h('div', { class: 'row' },
          h('div', { class: 'grow' }, h('h2', {}, due.length ? `今天要複習 ${due.length} 個詞塊` : '今天沒有要複習的詞塊 🎉'),
            h('p', { class: 'small muted' }, '加入後第 1、3、7、14 天複習，每次換不同題型。答錯會在明天再出現。')),
          h('button', { class: 'primary big', disabled: !due.length, onclick: () => startSession(due, true) }, '開始複習'),
          h('button', { disabled: !S.notebook.length, onclick: () => startSession(S.notebook.slice(), false), title: '不會改變複習排程' }, '全部再練一次（不計排程）'))),
      h('div', { class: 'card' }, h('div', { class: 'grid2' },
        h('div', { class: 'row' }, h('div', { class: 'grow' }, sel('影片', 'lesson', [['', '全部'], ...lessons])),
          h('div', { class: 'grow' }, sel('熟悉度', 'level', [['', '全部'], ['new', '新字'], ['learning', '學習中'], ['known', '熟悉']]))),
        h('label', { class: 'field', style: 'margin:0' }, h('span', {}, '搜尋'), h('input', { value: filter.q, placeholder: '英文、中文或例句', oninput: e => { filter.q = e.target.value; drawItems(); } })))),
      listBox,
      h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: exportNotebook }, '⬇ 匯出詞彙本（CSV）'),
        h('button', { class: 'ghost', onclick: () => SV.exportStudentCSV(S) }, '⬇ 匯出成績（CSV）')));
    drawItems();
  }
  function exportNotebook() {
    const st = S.student;
    const rows = [['姓名', '班級', '座號', '影片', '詞塊', '中文', '我的例句', '熟悉度', '加入日期', '下次複習', '複習紀錄']];
    for (const n of S.notebook) rows.push([st.name, st.class, st.seat, n.lessonTitle || n.lesson, n.text, n.zh, n.my_example,
      SV.SRS_LABEL[Math.min(n.stage, 4)], n.addedAt, n.due || '', n.history.map(x => `${x.date} ${TYPE_NAME[x.type]} ${x.result}`).join(' | ')]);
    SV.download(`notebook-${st.name || 'student'}-${SV.today()}.csv`, SV.toCSV(rows), 'text/csv');
  }

  /* ================= 複習 ================= */
  function startSession(items, scheduled) {
    const queue = items.slice().sort(() => Math.random() - 0.5);
    const results = [];
    let k = 0;
    const next = () => {
      player.stop();
      if (k >= queue.length) return finish();
      const n = queue[k++];
      quiz(n, k, queue.length, (result, type) => {
        results.push(result);
        if (scheduled) {
          n.history.push({ date: SV.today(), type, result });
          if (result === 'ok') n.stage = Math.min(n.stage + 1, SV.SRS_DAYS.length);
          else if (result === 'no') n.stage = Math.max(0, n.stage - 1);
          n.due = result === 'ok' ? SV.nextDue(n.addedAt, n.stage) : SV.addDays(SV.today(), 1);
          save();
        }
      }, next);
    };
    const finish = () => {
      spaceFn = null;
      const ok = results.filter(r => r === 'ok').length;
      app.replaceChildren(h('h1', {}, '複習完成！'), h('div', { class: 'card' },
        h('span', { class: 'stat' }, h('b', {}, `${ok}/${results.length}`), '答對'),
        h('p', {}, scheduled ? '答對的詞塊會在下一個間隔再出現；答錯的明天再複習。' : '這次練習不會改變複習排程。'),
        h('button', { class: 'primary big', onclick: renderList }, '回詞彙本')));
    };
    next();
  }

  function pickType(n) {
    let type = TYPES[n.history.length % TYPES.length];
    if (type === 'listen' && S.notebook.length < 2) type = 'dictate';
    if (type === 'colloc' && !blankedExample(n)) type = 'zh2en';
    return type;
  }
  function blankedExample(n) {
    const re = SV.targetRegex(n.text);
    for (const src of [n.example_new, n.my_example, ...(n.collocations || [])]) {
      if (src && re.test(src)) { const m = src.match(re); return { before: src.slice(0, m.index), after: src.slice(m.index + m[0].length), answer: m[0] }; }
    }
    return null;
  }

  function quiz(n, i, total, record, next) {
    const type = pickType(n);
    let done = false;
    const body = h('div', {});
    const fb = h('div', {});
    const finishQ = (result, msg) => {
      if (done) return; done = true;
      record(result, type);
      fb.replaceChildren(h('p', { class: result === 'ok' ? 'okmsg' : result === 'soso' ? '' : 'warn' }, msg),
        h('div', { class: 'flashcard' }, h('div', { class: 'head' }, h('span', { class: 'term en' }, n.text), h('span', {}, n.zh || '')),
          h('p', { class: 'en' }, '🎬 ', n.sentence), n.my_example ? h('p', { class: 'en' }, '✍ ', n.my_example) : null),
        h('div', { class: 'nav-bottom' }, h('span'), h('button', { class: 'primary big', onclick: next }, i < total ? '下一題 →' : '看結果 →')));
    };
    const play = () => playItem(n);
    spaceFn = null;

    if (type === 'listen') {
      spaceFn = play;
      const others = [...new Set(S.notebook.filter(x => x.text !== n.text).map(x => x.text))].sort(() => Math.random() - 0.5).slice(0, 3);
      const opts = [n.text, ...others].sort(() => Math.random() - 0.5);
      body.append(h('p', {}, '聽這句，裡面出現的是哪一個詞塊？'), h('div', { class: 'row' }, h('button', { class: 'primary', onclick: play }, '▶ 播放')),
        h('div', { class: 'choice en', style: 'margin-top:.6rem' }, opts.map(o => h('button', { onclick: e => {
          if (done) return;
          e.currentTarget.classList.add(o === n.text ? 'right' : 'wrongpick');
          finishQ(o === n.text ? 'ok' : 'no', o === n.text ? '✓ 答對了！' : `✗ 答案是「${n.text}」`);
        } }, o))));
    } else if (type === 'colloc') {
      const b = blankedExample(n);
      const inp = h('input', { class: 'blank en', size: b.answer.length + 4, autocomplete: 'off', spellcheck: false, autocapitalize: 'off' });
      const check = () => {
        const v = inp.value.trim(); if (!v) return;
        const ok = SV.targetRegex(n.text).test(v) || Compare.compare(b.answer, v).score.accuracy === 1;
        const close = !ok && Compare.compare(b.answer, v).score.accuracy >= 0.5;
        finishQ(ok ? 'ok' : close ? 'soso' : 'no', ok ? '✓ 答對了！' : `${close ? '△ 很接近' : '✗ 不對'}，答案是「${b.answer}」`);
      };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') check(); });
      body.append(h('p', {}, '填入適當的詞塊（中文提示：', n.zh || '—', '）'),
        h('p', { class: 'dict-sentence en' }, b.before, inp, b.after),
        h('div', { class: 'row' }, h('button', { class: 'primary', onclick: check }, '✓ 檢查'),
          h('button', { class: 'ghost', onclick: () => finishQ('no', `答案是「${b.answer}」（看了答案）`) }, '看答案')));
    } else if (type === 'dictate') {
      spaceFn = play;
      const ta = h('textarea', { class: 'en', rows: 2, spellcheck: false, autocapitalize: 'off', placeholder: '把聽到的句子打出來…' });
      const res = h('div', {});
      body.append(h('p', {}, '聽打原句：'), h('div', { class: 'row' }, h('button', { class: 'primary', onclick: play }, '▶ 播放'),
        h('button', { onclick: () => { player.rate = 0.75; playItem(n).then(() => { player.rate = S.settings.rate || 1; }); } }, '▶ 0.75x')),
        ta, res,
        h('div', { class: 'row', style: 'margin-top:.5rem' }, h('button', { class: 'primary', onclick: () => {
          if (!ta.value.trim()) return;
          const r = Compare.compare(n.sentence, ta.value);
          res.replaceChildren(h('div', { class: 'result en' }, Compare.render(r)));
          const acc = r.score.accuracy;
          finishQ(acc >= 0.85 ? 'ok' : acc >= 0.6 ? 'soso' : 'no', `正確率 ${Math.round(acc * 100)}%` + (acc >= 0.85 ? ' ✓' : ''));
        } }, '✓ 檢查'), h('button', { class: 'ghost', onclick: () => finishQ('no', '看了答案') }, '看答案')));
    } else {
      const reveal = h('div', {});
      body.append(h('p', {}, '看中文，先在心裡（或小聲）說出英文詞塊，再翻開對答案：'),
        h('p', { style: 'font-size:1.6rem;font-weight:700' }, n.zh || '—', h('span', { class: 'small muted' }, n.pos ? `　(${n.pos})` : '')),
        reveal,
        h('button', { class: 'primary', onclick: e => {
          e.currentTarget.remove();
          reveal.append(h('p', { class: 'en', style: 'font-size:1.5rem;font-weight:800' }, n.text),
            h('p', {}, '你剛剛說對了嗎？'),
            h('div', { class: 'choice' },
              h('button', { onclick: () => finishQ('ok', '很好！') }, '😀 說對了'),
              h('button', { onclick: () => finishQ('soso', '差一點，明天再練一次') }, '🤔 差一點'),
              h('button', { onclick: () => finishQ('no', '沒關係，明天再練一次') }, '😣 不會')));
        } }, '翻開'));
    }
    app.replaceChildren(
      h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => { player.stop(); renderList(); } }, '← 結束複習'),
        h('h2', { class: 'grow' }, `複習 ${i} / ${total}`), h('span', { class: 'chip' }, TYPE_NAME[type])),
      videoBox,
      h('div', { class: 'card' }, body, fb));
    videoBox.classList.toggle('hidden', !(type === 'listen' || type === 'dictate'));
    if (type === 'listen' || type === 'dictate') setVideo(n);
  }

  renderList();
})();
