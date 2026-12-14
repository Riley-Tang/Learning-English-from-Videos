/* 聽打比對：忽略大小寫與標點、縮寫等值、拼錯 1–2 個字母算「接近」，並產生口語小提醒 */
'use strict';
const Compare = (() => {
  const WHOLE = {
    gonna: 'going to', wanna: 'want to', gotta: 'got to', kinda: 'kind of', sorta: 'sort of', lotta: 'lot of',
    outta: 'out of', lemme: 'let me', gimme: 'give me', dunno: 'do not know', gotcha: 'got you', ya: 'you',
    "'cause": 'because', cause: 'because', cuz: 'because', cos: 'because', "y'all": 'you all', "ain't": 'is not',
    "can't": 'can not', cannot: 'can not', "won't": 'will not', "shan't": 'shall not', "i'm": 'i am',
    "let's": 'let us', ok: 'okay', alright: 'all right', "'em": 'them', till: 'until', "'til": 'until',
    coulda: 'could have', shoulda: 'should have', woulda: 'would have',
    '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven',
    '8': 'eight', '9': 'nine', '10': 'ten', '12': 'twelve', '20': 'twenty', '100': 'hundred',
  };
  const S_IS = new Set(['it', 'that', 'what', 'there', 'here', 'he', 'she', 'who', 'where', 'how', 'when', 'why', 'this']);

  /** 把一個原始字展開成比較用的 token（帶 alt 可接受的替代字） */
  function expandWord(raw) {
    let w = raw.toLowerCase().replace(/[‘’`´]/g, "'").replace(/[^a-z0-9' -]/g, '');
    const out = [];
    for (let piece of w.split(/[\s-]+/)) {
      if (piece !== "'cause" && piece !== "'em" && piece !== "'til") piece = piece.replace(/^'+|'+$/g, '');
      if (!piece) continue;
      if (WHOLE[piece]) { for (const p of WHOLE[piece].split(' ')) out.push({ w: p }); continue; }
      let m;
      if ((m = piece.match(/^(.+)n't$/))) { out.push({ w: m[1] }, { w: 'not' }); continue; }
      if ((m = piece.match(/^(.+)'re$/))) { out.push({ w: m[1] }, { w: 'are' }); continue; }
      if ((m = piece.match(/^(.+)'ve$/))) { out.push({ w: m[1] }, { w: 'have' }); continue; }
      if ((m = piece.match(/^(.+)'ll$/))) { out.push({ w: m[1] }, { w: 'will' }); continue; }
      if ((m = piece.match(/^(.+)'d$/))) { out.push({ w: m[1] }, { w: 'would', alt: ['had'] }); continue; }
      if ((m = piece.match(/^(.+)'s$/)) && S_IS.has(m[1])) { out.push({ w: m[1] }, { w: 'is', alt: ['has'] }); continue; }
      out.push({ w: piece.replace(/'/g, '') === piece ? piece : piece });
    }
    return out;
  }
  function tokenize(text) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const toks = [];
    words.forEach((orig, i) => { for (const t of expandWord(orig)) toks.push({ ...t, src: i }); });
    return { words, toks };
  }
  function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  const same = (e, x) => e.w === x.w || (e.alt || []).includes(x.w) || (x.alt || []).includes(e.w) || e.w.replace(/'/g, '') === x.w.replace(/'/g, '');
  const near = (e, x) => {
    const L = Math.max(e.w.length, x.w.length);
    if (Math.min(e.w.length, x.w.length) < 3) return false;
    return lev(e.w, x.w) <= (L >= 5 ? 2 : 1);
  };
  const RANK = { correct: 0, close: 1, wrong: 2, missing: 3 };

  /** 比對：回傳每個原始字的狀態 */
  function compare(expectedText, typedText) {
    const E = tokenize(expectedText), T = tokenize(typedText);
    const a = E.toks, b = T.toks, m = a.length, n = b.length;
    const cost = Array.from({ length: m + 1 }, () => new Float64Array(n + 1));
    for (let i = 1; i <= m; i++) cost[i][0] = i;
    for (let j = 1; j <= n; j++) cost[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
      const sub = same(a[i - 1], b[j - 1]) ? 0 : near(a[i - 1], b[j - 1]) ? 0.5 : 1.2;
      cost[i][j] = Math.min(cost[i - 1][j - 1] + sub, cost[i - 1][j] + 1, cost[i][j - 1] + 1);
    }
    const status = new Array(m), typed = new Array(m), extras = [];
    let i = m, j = n;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0) {
        const sub = same(a[i - 1], b[j - 1]) ? 0 : near(a[i - 1], b[j - 1]) ? 0.5 : 1.2;
        if (Math.abs(cost[i][j] - (cost[i - 1][j - 1] + sub)) < 1e-9) {
          status[i - 1] = sub === 0 ? 'correct' : sub === 0.5 ? 'close' : 'wrong';
          typed[i - 1] = T.words[b[j - 1].src];
          i--; j--; continue;
        }
      }
      if (i > 0 && Math.abs(cost[i][j] - (cost[i - 1][j] + 1)) < 1e-9) { status[i - 1] = 'missing'; i--; continue; }
      extras.unshift(T.words[b[j - 1].src]); j--;
    }
    // 合併回原始字
    const words = E.words.map(w => ({ text: w, status: null, typed: [] }));
    a.forEach((t, k) => {
      const W = words[t.src];
      if (W.status === null) W.status = status[k];
      else if (W.status !== status[k]) {
        const mix = new Set([W.status, status[k]]);
        W.status = mix.has('missing') && (mix.has('correct') || mix.has('close')) ? 'wrong'
          : (RANK[status[k]] > RANK[W.status] ? status[k] : W.status);
      }
      if (typed[k] && !W.typed.includes(typed[k])) W.typed.push(typed[k]);
    });
    for (const W of words) if (W.status === null) W.status = 'correct';   // 純標點等
    const c = { total: words.length, correct: 0, close: 0, wrong: 0, missing: 0 };
    for (const W of words) c[W.status]++;
    c.accuracy = c.total ? (c.correct + 0.5 * c.close) / c.total : 1;
    c.missedWords = words.filter(W => W.status !== 'correct').map(W => SV.stripPunct(W.text).toLowerCase()).filter(Boolean);
    return { words, extras, score: c };
  }

  /* ---------- 口語小提醒 ---------- */
  const REDUCTIONS = [
    [/\bgoing to\b(?! (?:the|a|an|my|your|his|her|school|work|church|bed)\b)/i, '“going to” 口語常說成 “gonna”'],
    [/\bwant to\b/i, '“want to” 口語常說成 “wanna”'],
    [/\b(?:have )?got to\b/i, '“got to” 口語常說成 “gotta”'],
    [/\bkind of\b/i, '“kind of” 口語常說成 “kinda”'],
    [/\bsort of\b/i, '“sort of” 口語常說成 “sorta”'],
    [/\ba lot of\b/i, '“a lot of” 連起來像 “a lotta”'],
    [/\bout of\b/i, '“out of” 連起來像 “outta”'],
    [/\blet me\b/i, '“let me” 口語常說成 “lemme”'],
    [/\bgive me\b/i, '“give me” 口語常說成 “gimme”'],
    [/\bdon'?t know\b/i, '“don’t know” 常說成 “dunno”'],
    [/\b(?:did|would|could|should) you\b/i, 'd + you 會連成 “ju”：did you → “didja”'],
    [/\bwhat do you\b/i, '“what do you” 常說成 “whaddaya”'],
    [/\bgot you\b/i, '“got you” 常說成 “gotcha”'],
    [/\bthem\b/i, '“them” 常弱讀成 “’em”'],
    [/\bbecause\b/i, '“because” 常說成 “’cause / cuz”'],
  ];
  const INFORMAL = {
    gonna: 'going to', wanna: 'want to', gotta: 'got to / have to', kinda: 'kind of', sorta: 'sort of',
    lemme: 'let me', gimme: 'give me', dunno: "don't know", outta: 'out of', "'cause": 'because', cuz: 'because',
    "y'all": 'you all', "ain't": "isn't / am not", ya: 'you', "'em": 'them', gotcha: 'got you',
  };
  const VOWEL = /^[aeiou]/i, CONS = /[bcdfghjklmnpqrstvwxz]$/i;

  /** text：原句；result：compare() 的結果（可省略） */
  function speechTips(text, result) {
    const tips = [];
    const lower = String(text || '').toLowerCase().replace(/[‘’]/g, "'");
    for (const w of lower.split(/\s+/)) {
      const k = w.replace(/^[^a-z']+|[^a-z']+$/g, '');
      if (INFORMAL[k]) tips.push(`口語縮讀：<b>${k}</b> = ${INFORMAL[k]}`);
    }
    for (const [re, tip] of REDUCTIONS) if (re.test(lower)) tips.push(tip);
    if (/\b\w+'(?:m|re|s|ve|ll|d)\b|n't\b/.test(lower)) tips.push('縮寫（I’m、it’s、don’t…）念得又輕又快，聽打時寫縮寫或完整形式都算對');
    // 錯字旁邊若有「子音 + 母音」連音，特別提醒
    if (result) {
      const W = result.words;
      for (let i = 0; i + 1 < W.length && tips.length < 5; i++) {
        const a = SV.stripPunct(W[i].text), b = SV.stripPunct(W[i + 1].text);
        if ((W[i].status !== 'correct' || W[i + 1].status !== 'correct') && CONS.test(a) && VOWEL.test(b) && !/[,.;:!?]$/.test(W[i].text)) {
          tips.push(`連音：<b>${SV.esc(a)} ${SV.esc(b)}</b> 會連在一起念：${SV.esc(a.toLowerCase())}‿${SV.esc(b.toLowerCase())}`);
        }
      }
    }
    return [...new Set(tips)].slice(0, 4);
  }

  /** 把比對結果畫成彩色字串 */
  function render(result) {
    const frag = document.createDocumentFragment();
    const label = { correct: '正確', close: '接近', wrong: '錯誤', missing: '漏掉' };
    result.words.forEach((W, i) => {
      const span = SV.h('span', { class: 'w ' + W.status, title: label[W.status] + (W.typed.length && W.status !== 'correct' ? `（你寫：${W.typed.join(' ')}）` : '') }, W.text);
      if ((W.status === 'wrong' || W.status === 'close') && W.typed.length) span.append(SV.h('sub', {}, W.typed.join(' ')));
      frag.append(span, i < result.words.length - 1 ? ' ' : '');
    });
    if (result.extras.length) frag.append(' ', SV.h('span', { class: 'w extra', title: '多打的字' }, '＋' + result.extras.join(' ')));
    return frag;
  }

  return { compare, speechTips, render, tokenize };
})();
