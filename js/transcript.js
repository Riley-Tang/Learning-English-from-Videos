/* 逐字稿處理：把 Whisper 的片段切成句子、分配每個字的時間 */
'use strict';
const TX = (() => {
  const ABBREV = new Set(['mr.', 'mrs.', 'ms.', 'dr.', 'st.', 'vs.', 'etc.', 'e.g.', 'i.e.', 'jr.', 'sr.']);
  const r2 = x => Math.round(x * 100) / 100;
  const wlen = w => Math.max(1, w.replace(/[^\w']/g, '').length) + 1;

  /** 把一段文字的字平均（依字母數）分配在 [start, end] */
  function spread(tokens, start, end) {
    const total = tokens.reduce((a, w) => a + wlen(w), 0) || 1;
    let t = start;
    return tokens.map(w => {
      const d = (end - start) * wlen(w) / total;
      const o = { w, start: r2(t), end: r2(t + d * 0.92) };
      t += d;
      return o;
    });
  }

  /** 移除 [Music]、(laughs) 之類的標記 */
  const clean = text => String(text || '').replace(/\[[^\]]*\]|\([^)]*\)|♪/g, ' ').replace(/\s+/g, ' ').trim();

  /** chunks: [{start, end, text}]（秒） → 字串流 */
  function wordsFromChunks(chunks) {
    const words = [];
    for (const c of chunks) {
      const toks = clean(c.text).split(' ').filter(Boolean);
      if (!toks.length || !(c.end > c.start)) continue;
      words.push(...spread(toks, c.start, c.end));
    }
    return words;
  }

  /** 字串流 → 句子 */
  function splitSentences(words, maxWords = 30, pauseSplit = 1.2) {
    const out = [];
    let cur = [];
    words.forEach((w, i) => {
      cur.push(w);
      const nxt = words[i + 1];
      const gap = nxt ? nxt.start - w.end : 99;
      const tok = w.w.toLowerCase();
      const ends = /[.?!]["')\]]*$/.test(tok) && !ABBREV.has(tok);
      if ((ends && (cur.length >= 3 || gap > 0.6)) || gap > pauseSplit || cur.length >= maxWords || !nxt) { out.push(cur); cur = []; }
    });
    return out.map((ws, i) => ({ id: 's' + String(i + 1).padStart(3, '0'), start: ws[0].start, end: ws[ws.length - 1].end, text: ws.map(w => w.w).join(' '), words: ws }));
  }

  /** 句子的文字或時間改過之後，重新分配字的時間 */
  function retime(s) {
    const toks = s.text.trim().split(/\s+/).filter(Boolean);
    s.text = toks.join(' ');
    const same = s.words && s.words.length === toks.length && s.words.every((w, i) => w.w === toks[i])
      && s.words[0].start >= s.start - 0.01 && s.words[s.words.length - 1].end <= s.end + 0.01;
    if (!same) s.words = spread(toks, s.start, s.end);
    return s;
  }

  /** 重新編號，回傳 舊 id → 新 id */
  function renumber(sentences) {
    const map = {};
    sentences.sort((a, b) => a.start - b.start);
    sentences.forEach((s, i) => { const id = 's' + String(i + 1).padStart(3, '0'); if (s.id) map[s.id] = id; s.id = id; });
    sentences.forEach((s, i) => { const nx = sentences[i + 1]; s.gap_after = r2(Math.max(0, (nx ? nx.start : s.end) - s.end)); });
    return map;
  }

  /** 把音訊在比較安靜的地方切成每段 ≤ 29 秒（Whisper 一次處理 30 秒） */
  function splitAudio(samples, sr = 16000, minS = 18, maxS = 28) {
    const frame = Math.round(sr * 0.05);
    const energy = i => { let e = 0; const a = i * frame, b = Math.min(samples.length, a + frame); for (let k = a; k < b; k++) e += samples[k] * samples[k]; return e; };
    const parts = [];
    let pos = 0;
    while (samples.length - pos > maxS * sr) {
      const lo = Math.floor((pos + minS * sr) / frame), hi = Math.floor((pos + maxS * sr) / frame);
      let best = lo, bestE = Infinity;
      for (let f = lo; f < hi; f++) { const e = energy(f); if (e < bestE) { bestE = e; best = f; } }
      const cut = best * frame + Math.floor(frame / 2);
      parts.push({ offset: pos / sr, audio: samples.subarray(pos, cut) });
      pos = cut;
    }
    if (samples.length - pos > sr * 0.3) parts.push({ offset: pos / sr, audio: samples.subarray(pos) });
    return parts;
  }

  /** 影片檔 → 16kHz 單聲道音訊 */
  async function decodeAudio(file, sr = 16000) {
    const buf = await file.arrayBuffer();
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Ctx(1, sr, sr);
    const audio = await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(buf, res, rej);
      if (p && p.then) p.then(res, rej);
    });
    if (audio.numberOfChannels === 1) return audio.getChannelData(0);
    const out = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) { const d = audio.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / audio.numberOfChannels; }
    return out;
  }

  return { spread, clean, wordsFromChunks, splitSentences, retime, renumber, splitAudio, decodeAudio };
})();
