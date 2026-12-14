/* 在瀏覽器裡用 Whisper 轉錄（transformers.js）。模型第一次會從 Hugging Face 下載，之後存在瀏覽器快取。 */
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';

env.allowLocalModels = false;
let asr = null, loaded = null, device = null, noGPU = false;

async function load(model) {
  if (asr && loaded === model) { postMessage({ type: 'ready', device }); return; }
  const files = {};
  const progress_callback = p => {
    if (p.status === 'progress' && p.total) {
      files[p.file] = { loaded: p.loaded, total: p.total };
      const loadedBytes = Object.values(files).reduce((a, f) => a + f.loaded, 0);
      const totalBytes = Object.values(files).reduce((a, f) => a + f.total, 0);
      postMessage({ type: 'download', loaded: loadedBytes, total: totalBytes });
    }
  };
  const tries = [];
  if (!noGPU && self.navigator && navigator.gpu) tries.push({ device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } });
  tries.push({ device: 'wasm', dtype: 'q8' });
  let lastErr = null;
  for (const opt of tries) {
    try {
      asr = await pipeline('automatic-speech-recognition', model, { ...opt, progress_callback });
      loaded = model; device = opt.device;
      postMessage({ type: 'ready', device });
      return;
    } catch (e) { lastErr = e; asr = null; }
  }
  throw lastErr;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') await load(data.model);
    else if (data.type === 'chunk') {
      let out;
      try { out = await asr(data.audio, { return_timestamps: true }); }
      catch (e) {
        if (device !== 'webgpu') throw e;
        // GPU 模式失敗：改用一般模式重來
        noGPU = true; const m = loaded; asr = null; loaded = null;
        await load(m);
        out = await asr(data.audio, { return_timestamps: true });
      }
      const chunks = (out.chunks || []).map(c => ({ start: c.timestamp[0], end: c.timestamp[1], text: c.text }));
      postMessage({ type: 'chunk', index: data.index, chunks, text: out.text });
    }
  } catch (e) {
    postMessage({ type: 'error', message: String((e && e.message) || e) });
  }
};
