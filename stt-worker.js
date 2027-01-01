/* Blitz Scorer: speech-to-text worker. Runs a Whisper model inside the browser,
   on the graphics card (WebGPU) when there is one and on the processor otherwise.
   The audio never leaves the device; only the model files are downloaded. */
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0';

let asr = null;
let initTokens = null;
let hint = { names: '', ids: null };

const files = {};
function onProgress(p) {
  if (p.status !== 'progress' || !p.total) return;
  files[p.file] = [p.loaded, p.total];
  let loaded = 0, total = 0;
  for (const [l, t] of Object.values(files)) { loaded += l; total += t; }
  postMessage({ type: 'progress', pct: Math.min(99, Math.floor(loaded / total * 100)), mb: Math.round(total / 1e6) });
}

async function gpuInfo() {
  try {
    const adapter = self.navigator && navigator.gpu && (await navigator.gpu.requestAdapter());
    return adapter ? { halfFloat: adapter.features.has('shader-f16') } : null;
  } catch (e) { return null; }
}

async function load(force) {
  // Same model either way (Whisper base, English). On a graphics card it takes
  // well under a second per clip; on the processor alone it takes a few seconds.
  const model = 'onnx-community/whisper-base.en';
  const attempts = force ? [force] : [];
  if (!force) {
    const gpu = await gpuInfo();
    if (gpu) attempts.push({ device: 'webgpu', model, dtype: { encoder_model: gpu.halfFloat ? 'fp16' : 'fp32', decoder_model_merged: 'q4' } });
    attempts.push({ device: 'wasm', model, dtype: 'q8' });
  }
  let lastError = null;
  for (const a of attempts) {
    try {
      postMessage({ type: 'progress', pct: 0, mb: 0 });
      asr = await pipeline('automatic-speech-recognition', a.model, { device: a.device, dtype: a.dtype, progress_callback: onProgress });
      await asr(new Float32Array(16000)); // first run is slow, so do it before a real clip arrives
      try { initTokens = asr.model._retrieve_init_tokens(asr.model._prepare_generation_config(null, {})).map(Number); } catch (e) { initTokens = null; }
      postMessage({ type: 'ready', device: a.device, model: a.model });
      return;
    } catch (e) {
      lastError = e;
      asr = null;
    }
  }
  postMessage({ type: 'failed', message: String((lastError && lastError.message) || lastError) });
}

// Whisper can be shown some earlier text before it starts. Giving it the player
// names makes it spell them the roster's way. Names only, never numbers, so a
// stretch of noise can't be "heard" as a score.
function hintIds(names) {
  if (!names || !initTokens) return null;
  if (hint.names !== names) {
    hint = { names, ids: null };
    try {
      const prev = asr.tokenizer.convert_tokens_to_ids(['<|startofprev|>'])[0];
      const words = asr.tokenizer.encode(' ' + names, { add_special_tokens: false }).map(Number);
      if (Number.isInteger(prev) && words.length && words.length < 100) hint.ids = [prev, ...words, ...initTokens];
    } catch (e) { hint.ids = null; }
  }
  return hint.ids;
}

async function run(id, audio, names) {
  const t0 = performance.now();
  let text = '';
  try {
    const ids = hintIds(names);
    if (ids) {
      const { input_features } = await asr.processor(audio);
      const out = await asr.model.generate({ inputs: input_features, decoder_input_ids: [ids], max_new_tokens: 120 });
      const tokens = (out.sequences || out)[0].tolist().map(Number).slice(ids.length);
      text = asr.tokenizer.decode(tokens, { skip_special_tokens: true });
    } else {
      text = (await asr(audio)).text;
    }
    postMessage({ type: 'result', id, text: String(text).trim(), ms: Math.round(performance.now() - t0) });
  } catch (e) {
    postMessage({ type: 'result', id, text: '', ms: Math.round(performance.now() - t0), error: String((e && e.message) || e) });
  }
}

let queue = Promise.resolve();
self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'load') queue = queue.then(() => load(m.force));
  else if (m.type === 'run') queue = queue.then(() => (asr ? run(m.id, m.audio, m.names) : postMessage({ type: 'result', id: m.id, text: '', ms: 0, error: 'model not loaded' })));
};
