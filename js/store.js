/* 裝置內儲存：課程、影片（IndexedDB）
   lessons  : lessonId → 課程包 { format, version, lesson, transcript, video:{name,size,duration} }
   videos   : 'lesson:<id>' 或 'proj:<id>' → 影片檔（Blob）
   projects : projectId → 老師的備課專案 */
'use strict';
const Store = (() => {
  let dbp = null;
  function open() {
    if (!dbp) dbp = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('這個瀏覽器不支援 IndexedDB（請不要用無痕模式）')); return; }
      const r = indexedDB.open('standup-vocab', 1);
      r.onupgradeneeded = () => {
        for (const s of ['lessons', 'videos', 'projects']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return dbp;
  }
  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('儲存空間不足或被瀏覽器拒絕'));
    });
  }
  const urlCache = new Map();
  const api = {
    get: (s, k) => run(s, 'readonly', st => st.get(k)),
    put: (s, k, v) => run(s, 'readwrite', st => st.put(v, k)),
    del: (s, k) => run(s, 'readwrite', st => st.delete(k)),
    all: s => run(s, 'readonly', st => st.getAll()),
    keys: s => run(s, 'readonly', st => st.getAllKeys()),
    /** 影片的 blob URL（同一支影片重複使用同一個 URL） */
    async videoURL(key) {
      if (urlCache.has(key)) return urlCache.get(key);
      const blob = await api.get('videos', key);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      urlCache.set(key, url);
      return url;
    },
    async putVideo(key, blob) {
      if (urlCache.has(key)) { URL.revokeObjectURL(urlCache.get(key)); urlCache.delete(key); }
      await api.put('videos', key, blob);
    },
    async delVideo(key) {
      if (urlCache.has(key)) { URL.revokeObjectURL(urlCache.get(key)); urlCache.delete(key); }
      await api.del('videos', key);
    },
    /** 請瀏覽器不要自動清掉資料（Safari 特別需要） */
    async persist() {
      try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) { /* 不支援 */ }
      return false;
    },
  };
  return api;
})();

/** 課程包的格式檢查 */
const LessonPkg = {
  FORMAT: 'standup-vocab-lesson',
  validate(p) {
    if (!p || p.format !== LessonPkg.FORMAT) return '不是這個工具匯出的課程檔';
    if (!p.lesson || !p.lesson.id || !p.transcript || !Array.isArray(p.transcript.sentences)) return '課程檔內容不完整';
    return null;
  },
};
