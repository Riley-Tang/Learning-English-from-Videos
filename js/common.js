/* 共用工具：資料載入、片段播放、localStorage、CSV 匯出 */
'use strict';
const SV = {};

/* ---------- DOM ---------- */
SV.h = function (tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' && (tag === 'textarea' || tag === 'input')) el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
};
SV.$ = (sel, root = document) => root.querySelector(sel);
SV.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
SV.toast = function (msg, ms = 2200) {
  let t = SV.$('#toast');
  if (!t) { t = SV.h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._tm); t._tm = setTimeout(() => t.classList.remove('show'), ms);
};

/* ---------- 資料 ---------- */
SV.fetchJSON = async function (url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`讀不到 ${url}（${r.status}）`);
  return r.json();
};
/** 從裝置內讀出課程與影片 → { D, hasVideo } */
SV.loadLesson = async function (lessonId) {
  const pkg = await Store.get('lessons', lessonId);
  if (!pkg) throw new Error('這台裝置上找不到這份課程，請重新匯入。');
  const url = await Store.videoURL('lesson:' + lessonId);
  const D = SV.prepareLesson(pkg.lesson, { ...pkg.transcript, video: url });
  D.pkg = pkg;
  return D;
};
/** 匯入課程檔與影片檔（可一次選多個）。回傳訊息陣列 */
SV.importFiles = async function (fileList) {
  const files = [...fileList];
  const msgs = [], pkgs = [], videos = [];
  for (const f of files) {
    if (/\.json$/i.test(f.name) || f.type === 'application/json') {
      try {
        const p = JSON.parse(await f.text());
        const err = LessonPkg.validate(p);
        if (err) msgs.push(`✗ ${f.name}：${err}`); else pkgs.push(p);
      } catch (e) { msgs.push(`✗ ${f.name}：不是合法的課程檔`); }
    } else if (/^video\//.test(f.type) || /\.(mp4|m4v|mov|webm)$/i.test(f.name)) videos.push(f);
    else msgs.push(`✗ ${f.name}：不認得的檔案類型`);
  }
  const used = new Set();
  const pick = p => {
    const v = p.video || {};
    let f = videos.find(x => !used.has(x) && x.size === v.size)
      || videos.find(x => !used.has(x) && x.name === v.name);
    if (!f && pkgs.length === 1 && videos.length === 1) f = videos[0];
    if (f) used.add(f);
    return f;
  };
  for (const p of pkgs) {
    const id = p.lesson.id;
    await Store.put('lessons', id, p);
    const f = pick(p);
    if (f) { await Store.putVideo('lesson:' + id, f); msgs.push(`✓ 已匯入「${p.lesson.title}」（含影片）`); }
    else {
      const has = await Store.get('videos', 'lesson:' + id);
      msgs.push(has ? `✓ 已更新「${p.lesson.title}」（沿用原本的影片）` : `△ 已匯入「${p.lesson.title}」，但還缺影片：請在課程旁按「選擇影片」`);
    }
  }
  // 只選了影片：如果只有一份課程缺影片，就配給它
  const left = videos.filter(v => !used.has(v));
  if (left.length && !pkgs.length) {
    const all = await Store.all('lessons');
    const missing = [];
    for (const p of all) if (!(await Store.get('videos', 'lesson:' + p.lesson.id))) missing.push(p);
    for (const v of left) {
      const p = missing.find(x => (x.video || {}).size === v.size) || (missing.length === 1 ? missing[0] : null);
      if (p) { await Store.putVideo('lesson:' + p.lesson.id, v); missing.splice(missing.indexOf(p), 1); msgs.push(`✓ 影片已配到「${p.lesson.title}」`); }
      else msgs.push(`✗ ${v.name}：不知道是哪一課的影片，請在課程旁按「選擇影片」`);
    }
  } else for (const v of left) msgs.push(`✗ ${v.name}：沒有對應的課程檔`);
  if (pkgs.length || videos.length) Store.persist();
  return msgs;
};
SV.lessonToPackage = (lesson, transcript, video) => ({
  format: LessonPkg.FORMAT, version: 1, exportedAt: new Date().toISOString(), lesson,
  transcript: { id: transcript.id, title: transcript.title, duration: transcript.duration, sentences: transcript.sentences },
  video: { name: video.name, size: video.size, duration: transcript.duration },
});
/** 依課程設定整理出可用的句子與目標詞（套用範圍與排除） */
SV.prepareLesson = function (lesson, transcript) {
  const all = transcript.sentences;
  let from = 0, to = all.length - 1;
  if (lesson.range && lesson.range.from) from = Math.max(0, all.findIndex(s => s.id === lesson.range.from));
  if (lesson.range && lesson.range.to) { const i = all.findIndex(s => s.id === lesson.range.to); if (i >= 0) to = i; }
  const excluded = new Set(lesson.excluded_sentences || []);
  const sentences = all.slice(from, to + 1).filter(s => !excluded.has(s.id));
  const byId = Object.fromEntries(all.map(s => [s.id, s]));
  const targets = (lesson.targets || []).filter(t => byId[t.sentence] && !excluded.has(t.sentence)).map(t => {
    const s = byId[t.sentence];
    const [a, b] = t.word_range;
    return { ...t, lemma: t.lemma || (window.Levels ? Levels.lemma(t.text) : t.text), start: s.words[a].start, end: s.words[b].end, sentenceText: s.text, sentenceStart: s.start, sentenceEnd: s.end };
  });
  return { lesson, transcript, sentences, byId, targets, video: transcript.video };
};
SV.stripPunct = w => w.replace(/^[^\w']+|[^\w']+$/g, '');

/* ---------- 日期 ---------- */
SV.today = function () { const d = new Date(); return SV.isoDate(d); };
SV.isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
SV.addDays = function (iso, n) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return SV.isoDate(d); };

/* ---------- 學生狀態（localStorage） ---------- */
SV.KEY = 'svocab:v1';
SV.defaultState = () => ({
  student: { name: '', class: '', seat: '' },
  settings: { subtitles: false, rate: 1, hints: true },
  lessons: {}, notebook: [],
});
SV.loadState = function () {
  let s;
  try { s = JSON.parse(localStorage.getItem(SV.KEY)); } catch (e) { s = null; }
  const d = SV.defaultState();
  if (!s) return d;
  return { ...d, ...s, student: { ...d.student, ...s.student }, settings: { ...d.settings, ...s.settings } };
};
SV.saveState = function (state) {
  try { localStorage.setItem(SV.KEY, JSON.stringify(state)); }
  catch (e) { SV.toast('無法儲存進度（瀏覽器儲存空間已滿或被停用）'); }
};

/* ---------- 間隔複習 ---------- */
SV.SRS_DAYS = [1, 3, 7, 14];          // 從加入那天起算的第幾天
SV.SRS_LABEL = ['新字', '學習中', '學習中', '快熟了', '熟悉'];
SV.nextDue = function (addedAt, stage) {
  if (stage >= SV.SRS_DAYS.length) return null;
  const due = SV.addDays(addedAt, SV.SRS_DAYS[stage]);
  const tomorrow = SV.addDays(SV.today(), 1);
  return due < tomorrow ? tomorrow : due;
};

/* ---------- 片段播放器 ---------- */
SV.ClipPlayer = class {
  constructor(video) {
    this.v = video; this.stopAt = null; this.raf = 0; this.listeners = [];
    video.addEventListener('timeupdate', () => this._emit());
  }
  get rate() { return this._rate || 1; }
  set rate(r) { this._rate = r; this.v.playbackRate = r; }
  async play(start, end) {
    const v = this.v;
    if (!v.getAttribute('src')) { SV.toast('影片沒有載入'); return; }
    cancelAnimationFrame(this.raf);
    if (v.readyState < 1) {
      await new Promise(r => { v.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 4000); });
    }
    this.stopAt = end == null ? null : end + 0.2;   // 字的結束時間常偏早，多留一點
    v.playbackRate = this.rate;
    v.currentTime = Math.max(0, start - 0.05);
    try { await v.play(); } catch (e) { /* 使用者尚未互動時可能被擋 */ }
    const tick = () => {
      if (this.stopAt == null) return;
      if (v.currentTime >= this.stopAt) { v.pause(); this.stopAt = null; return; }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  stop() { this.stopAt = null; cancelAnimationFrame(this.raf); this.v.pause(); }
  onTime(fn) { this.listeners.push(fn); }
  _emit() { for (const fn of this.listeners) fn(this.v.currentTime); }
};

/** 空白鍵播放：打字欄位裡的空白鍵照常輸入，其他地方的空白鍵一律觸發 fn */
SV.onSpace = function (fn) {
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space' && e.key !== ' ') return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    fn();
  });
};

/* ---------- 下載 / CSV ---------- */
SV.download = function (filename, text, mime = 'application/json') {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const a = SV.h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
SV.toCSV = function (rows) {
  const cell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');   // BOM 讓 Excel 正確顯示中文
};
SV.SELF_ITEMS = [
  ['understand_joke', '我聽得懂笑點'],
  ['dictate_targets', '我能聽寫出目標詞'],
  ['use_words', '我記得新詞塊的意思'],
];
/** 一位學生、每份課程一列 */
SV.exportStudentCSV = function (state) {
  const st = state.student;
  const head = ['姓名', '班級', '座號', '課程', '聽打難度', '聽打正確率(%)', '聽打字數', '接近', '錯/漏', '看答案次數',
    '理解題正確率(%)', 'CCQ正確率(%)', '最常錯的詞', ...SV.SELF_ITEMS.map(x => '自評:' + x[1]), '加入詞彙本', '預測', '完成時間'];
  const rows = [head];
  for (const [lid, L] of Object.entries(state.lessons)) {
    const sum = SV.summarizeLesson(L);
    rows.push([st.name, st.class, st.seat, L.title || lid, Object.keys(sum.levels).join('/'),
      sum.accuracy == null ? '' : Math.round(sum.accuracy * 100), sum.total, sum.close, sum.wrong + sum.missing, sum.hints,
      (L.gist && L.gist.score != null) ? Math.round(L.gist.score * 100) : '', sum.ccqRate == null ? '' : Math.round(sum.ccqRate * 100), sum.topMissed.slice(0, 3).map(x => x[0]).join(' / '),
      ...SV.SELF_ITEMS.map(x => ({ yes: 'yes', soso: 'so-so', no: 'no' }[(L.self || {})[x[0]]] || '')),
      state.notebook.filter(n => n.lesson === lid).length,
      L.prediction || '', L.completedAt || '']);
  }
  const name = `${st.class || 'class'}-${st.seat || ''}-${st.name || 'student'}-${SV.today()}.csv`.replace(/[\\/:*?"<>|\s]+/g, '_');
  SV.download(name, SV.toCSV(rows), 'text/csv');
};
SV.summarizeLesson = function (L) {
  const out = { total: 0, correct: 0, close: 0, wrong: 0, missing: 0, hints: 0, levels: {}, missed: {}, ccqOk: 0, ccqAll: 0 };
  for (const [key, it] of Object.entries(L.dictation || {})) {
    if (it.hinted) out.hints++;
    if (!it.score) continue;
    out.levels[key.split(':')[0]] = true;
    for (const k of ['total', 'correct', 'close', 'wrong', 'missing']) out[k] += it.score[k] || 0;
    for (const w of it.score.missedWords || []) out.missed[w] = (out.missed[w] || 0) + 1;
  }
  for (const n of Object.values(L.notice || {})) {
    if (n.revealed) out.hints++;
    for (const ok of n.ccqOk || []) { out.ccqAll++; if (ok) out.ccqOk++; }
  }
  if ((L.production || {}).hinted) out.hints++;
  out.accuracy = out.total ? (out.correct + 0.5 * out.close) / out.total : null;
  out.ccqRate = out.ccqAll ? out.ccqOk / out.ccqAll : null;
  out.topMissed = Object.entries(out.missed).sort((a, b) => b[1] - a[1]);
  return out;
};

/** 檢查句子裡是否用了某個目標詞（容許時態、單複數變化） */
SV.targetRegex = function (text) {
  const IRREG = { got: 'g(?:et|ot|ets|etting|otten)', get: 'g(?:et|ot|ets|etting|otten)', met: 'meet(?:s|ing)?|met',
    meet: 'meet(?:s|ing)?|met', kept: 'keep(?:s|ing)?|kept', keep: 'keep(?:s|ing)?|kept', hit: 'hit(?:s|ting)?',
    put: 'put(?:s|ting)?', made: 'mak(?:e|es|ing)|made', make: 'mak(?:e|es|ing)|made', took: 'tak(?:e|es|ing|en)|took',
    take: 'tak(?:e|es|ing|en)|took', went: 'go(?:es|ing|ne)?|went', go: 'go(?:es|ing|ne)?|went',
    yourself: '(?:yourself|myself|himself|herself|themselves|ourselves|yourselves|itself|oneself)',
    your: '(?:your|my|his|her|their|our|its)', you: '(?:you|me|him|her|them|us|it)' };
  const parts = text.toLowerCase().replace(/[^a-z' ]/g, ' ').split(/\s+/).filter(Boolean).map(w => {
    if (/^(a|an|the)$/.test(w)) return null;          // 冠詞可換成其他字或省略
    if (IRREG[w]) return `(?:${IRREG[w]})`;
    const IRR = (typeof Levels !== 'undefined' && Levels.IRR) || {};
    const base = IRR[w] || w;
    const irr = Object.keys(IRR).filter(k => IRR[k] === base && k !== w);   // 不規則變化（kept/keep、was/be…）
    if (base === 'be') return '(?:be|is|are|am|was|were|been|being)';
    let stem = base.replace(/(ing|ed|es|s)$/, '');
    if (stem.length < 3) stem = base;
    stem = stem.replace(/(.)\1$/, '$1').replace(/e$/, '');
    const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let re = /[^aeiou]y$/.test(stem) ? esc(stem.slice(0, -1)) + "(?:y|i)[a-z']*" : esc(stem) + "[a-z']*";   // try → tried / tries
    const alts = [re, ...[w, ...irr].filter(x => x !== base).map(esc)];
    return alts.length > 1 ? `(?:${alts.join('|')})` : re;
  });
  while (parts.length && parts[parts.length - 1] === null) parts.pop();
  let src = '';
  parts.forEach((p, i) => {
    if (p === null) { src += "(?:[a-z']+[\\s,]+)?"; return; }
    src += p + (i < parts.length - 1 ? '[\\s,]+' : '');
  });
  return new RegExp('\\b' + src + '\\b', 'i');
};
SV.usesTarget = (sentence, targetText) => SV.targetRegex(targetText).test(sentence || '');
