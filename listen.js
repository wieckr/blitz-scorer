/* Blitz Scorer: on-device listening. Records the microphone, cuts the recording
   into short clips at pauses, evens out loud and quiet voices, and has the
   speech model in stt-worker.js turn each clip into text. */
(function (root) {
  'use strict';

  const RATE = 16000;        // samples per second the speech model expects
  const FRAME = 320;         // 20 ms
  const PAUSE_FRAMES = 22;   // 0.44 s of quiet ends a clip
  const MAX_FRAMES = 250;    // 5 s: cut anyway so results keep coming
  const PEEK_MS = 1200;      // how often to take an early look at a clip still being recorded
  const MIN_SPEECH = 8;      // a clip needs at least 0.16 s of voice
  const PREROLL = 25;        // keep 0.5 s before the first voice
  const MAX_JOB = RATE * 28; // the model reads up to 30 s at a time

  const AC = root.AudioContext || root.webkitAudioContext;
  const supported = !!(root.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia &&
    root.Worker && root.AudioWorkletNode && AC && root.WebAssembly);

  const L = {
    supported,
    model: { state: 'idle', pct: 0, mb: 0, device: '', error: '' }, // idle | loading | ready | failed
    active: false,   // the microphone is open
    busy: false,     // the model is working on something
    lastSpeech: 0,   // when a voice was last picked up
    names: '',       // roster hint for the model
    on: { change() {}, text() {}, partial() {}, level() {} },
  };

  /* ---------- the speech model ---------- */

  let worker = null;
  let jobId = 0;
  const pending = []; // finished clips waiting for the model
  let peek = null;    // an early look in progress: { id, gen }
  let clipGen = 0;    // goes up each time a clip is closed or thrown away
  let lastPeek = 0;

  function preload() {
    if (!supported || worker) return;
    L.model.state = 'loading';
    try {
      worker = new Worker('stt-worker.js', { type: 'module' });
    } catch (e) {
      L.model.state = 'failed';
      L.model.error = String(e.message || e);
      L.on.change();
      return;
    }
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'progress') { L.model.pct = m.pct; L.model.mb = m.mb; }
      else if (m.type === 'ready') { L.model.state = 'ready'; L.model.device = m.device; dispatch(); }
      else if (m.type === 'failed') { L.model.state = 'failed'; L.model.error = m.message; pending.length = 0; }
      else if (m.type === 'result') {
        L.busy = false;
        if (peek && peek.id === m.id) {
          if (peek.gen === clipGen && m.text) L.on.partial(m.text); // still the same open clip
          peek = null;
        } else if (m.text) L.on.text(m.text);
        dispatch();
      }
      L.on.change();
    };
    worker.onerror = (e) => {
      L.model.state = 'failed';
      L.model.error = String(e.message || 'could not start');
      pending.length = 0;
      L.busy = false;
      L.on.change();
    };
    worker.postMessage({ type: 'load' });
    L.on.change();
  }

  // Sends the waiting clips to the model as one job, so a slow device catches up
  // by reading several clips at once instead of falling further behind.
  function dispatch() {
    if (L.model.state !== 'ready' || L.busy || !pending.length) return;
    let size = 0, count = 0;
    while (count < pending.length && (count === 0 || size + pending[count].length <= MAX_JOB)) size += pending[count++].length;
    const audio = new Float32Array(size);
    let at = 0;
    for (const clip of pending.splice(0, count)) { audio.set(clip, at); at += clip.length; }
    const levelled = level(audio);
    L.busy = true;
    worker.postMessage({ type: 'run', id: ++jobId, audio: levelled, names: L.names }, [levelled.buffer]);
  }

  /* ---------- evening out loud and quiet voices ---------- */

  // Each stretch of sound is brought to about the same loudness, so someone at
  // the far end of the table reaches the model as clearly as someone beside the
  // microphone. Stretches that are only room noise are left alone.
  function level(x) {
    const n = Math.ceil(x.length / FRAME);
    if (n < 3) return x.slice();
    const rms = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let j = i * FRAME, end = Math.min(x.length, j + FRAME); j < end; j++) { s += x[j] * x[j]; c++; }
      rms[i] = Math.sqrt(s / Math.max(1, c));
    }
    const sorted = Array.from(rms).sort((a, b) => a - b);
    const floor = Math.max(sorted[Math.floor(n * 0.1)], 1e-4);
    const gain = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let peak = 0;
      for (let k = Math.max(0, i - 10); k <= Math.min(n - 1, i + 10); k++) peak = Math.max(peak, rms[k]);
      gain[i] = peak < floor * 1.6 ? 1 : Math.min(20, Math.max(0.5, 0.1 / peak));
    }
    const smooth = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) { s += gain[k]; c++; }
      smooth[i] = s / c;
    }
    const y = new Float32Array(x.length);
    for (let j = 0; j < x.length; j++) {
      const f = j / FRAME - 0.5;
      const i0 = Math.max(0, Math.min(n - 1, Math.floor(f)));
      const i1 = Math.min(n - 1, i0 + 1);
      const a = Math.max(0, Math.min(1, f - i0));
      const v = x[j] * (smooth[i0] * (1 - a) + smooth[i1] * a);
      y[j] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
    return y;
  }

  /* ---------- cutting the recording into clips ---------- */

  let frames = [];     // 20 ms frames of the clip being recorded
  let loud = [];       // loudness of each of those frames
  let voiced = [];     // whether each frame held a voice
  let quietRun = 0;
  let recent = [];     // loudness of the last 3 s, to find the room's noise level
  let frame = new Float32Array(FRAME), fill = 0;
  let meter = 0, meterTick = 0;

  function resetClip() {
    frames = []; loud = []; voiced = []; quietRun = 0; clipGen++;
  }

  // While a clip is still being recorded and the model is free, transcribe what
  // there is so far. The page shows it as a provisional score until the finished
  // clip confirms it. Only on a graphics card, where a look costs half a second.
  function peekAtClip(speech) {
    if (L.model.state !== 'ready' || L.model.device !== 'webgpu' || L.busy || pending.length) return;
    if (speech < MIN_SPEECH || frames.length < 40 || Date.now() - lastPeek < PEEK_MS) return;
    lastPeek = Date.now();
    const audio = new Float32Array(frames.length * FRAME);
    frames.forEach((f, i) => audio.set(f, i * FRAME));
    const levelled = level(audio);
    L.busy = true;
    peek = { id: ++jobId, gen: clipGen };
    worker.postMessage({ type: 'run', id: peek.id, audio: levelled, names: L.names }, [levelled.buffer]);
  }
  function voicedCount() {
    let c = 0;
    for (let i = 0; i < voiced.length; i++) if (voiced[i]) c++;
    return c;
  }
  function closeClip(upTo) {
    const take = frames.slice(0, upTo);
    const clip = new Float32Array(take.length * FRAME);
    take.forEach((f, i) => clip.set(f, i * FRAME));
    frames = frames.slice(upTo); loud = loud.slice(upTo); voiced = voiced.slice(upTo);
    quietRun = 0;
    clipGen++;
    pending.push(clip);
    while (pending.length > 12) pending.shift(); // never hold more than a minute or so
    dispatch();
    L.on.change();
  }

  function onFrame(f) {
    let s = 0;
    for (let i = 0; i < FRAME; i++) s += f[i] * f[i];
    const r = Math.sqrt(s / FRAME);

    recent.push(r);
    if (recent.length > 150) recent.shift();
    let floor = Infinity;
    for (let i = 0; i < recent.length; i++) if (recent[i] < floor) floor = recent[i];
    const isVoice = r > Math.max(floor * 2.2, 0.0012);

    frames.push(f); loud.push(r); voiced.push(isVoice);
    if (isVoice) { quietRun = 0; L.lastSpeech = Date.now(); } else quietRun++;

    meter = Math.max(r, meter * 0.85);
    if (++meterTick % 5 === 0) L.on.level(Math.min(1, meter * 6));

    const speech = voicedCount();
    if (speech >= MIN_SPEECH && quietRun >= PAUSE_FRAMES) {
      closeClip(frames.length);
    } else if (frames.length >= MAX_FRAMES && speech >= MIN_SPEECH) {
      // No pause came. Cut at the quietest moment of the last 1.5 s.
      let cut = frames.length, best = Infinity;
      for (let i = frames.length - 75; i < frames.length - 2; i++) {
        const v = loud[i] + loud[i + 1] + loud[i + 2];
        if (v < best) { best = v; cut = i + 1; }
      }
      closeClip(cut);
    } else if (speech < MIN_SPEECH && frames.length > 2 * PREROLL) {
      const drop = frames.length - PREROLL; // nothing said yet: keep a short lead-in only
      frames = frames.slice(drop); loud = loud.slice(drop); voiced = voiced.slice(drop);
    } else {
      peekAtClip(speech);
    }
  }

  /* ---------- the microphone ---------- */

  let ctx = null, stream = null, source = null, node = null, mute = null;
  let step = 1, acc = 0, accN = 0, pos = 0;
  let opening = false;

  function onAudio(chunk) {
    if (!L.active) return;
    // Bring the microphone's sample rate down to the model's by averaging.
    for (let i = 0; i < chunk.length; i++) {
      acc += chunk[i]; accN++; pos += 1;
      if (pos >= step) {
        frame[fill++] = acc / accN;
        acc = 0; accN = 0; pos -= step;
        if (fill === FRAME) { onFrame(frame); frame = new Float32Array(FRAME); fill = 0; }
      }
    }
  }

  async function openMic(deviceId) {
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
    if (deviceId) {
      try { return await navigator.mediaDevices.getUserMedia({ audio: Object.assign({ deviceId: { exact: deviceId } }, audio) }); }
      catch (e) { if (e.name !== 'OverconstrainedError' && e.name !== 'NotFoundError') throw e; } // that mic is gone: use the default
    }
    return navigator.mediaDevices.getUserMedia({ audio });
  }

  // Opens the microphone and starts cutting clips. Rejects with the browser's
  // error (NotAllowedError, NotFoundError, ...) if the microphone can't be used.
  async function start(opts) {
    if (!supported) throw new Error('unsupported');
    if (L.active || opening) return;
    opening = true;
    let s = null, c = null;
    try {
      preload();
      L.names = (opts && opts.names) || '';
      s = await openMic(opts && opts.deviceId);
      c = new AC();
      await c.audioWorklet.addModule('capture-worklet.js');
      if (c.state === 'suspended') await c.resume();
    } catch (e) {
      if (s) s.getTracks().forEach((t) => t.stop());
      if (c) c.close();
      throw e;
    } finally {
      opening = false;
    }
    stream = s; ctx = c;
    step = ctx.sampleRate / RATE; acc = 0; accN = 0; pos = 0; fill = 0;
    resetClip(); recent = []; meter = 0;
    source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'capture');
    node.port.onmessage = (ev) => onAudio(ev.data);
    mute = ctx.createGain();
    mute.gain.value = 0; // keeps the audio graph running without playing the room back
    source.connect(node); node.connect(mute); mute.connect(ctx.destination);
    L.active = true;
    L.lastSpeech = Date.now();
    L.on.change();
  }

  // Closes the microphone. Anything already said still gets transcribed.
  function stop() {
    if (!L.active) return;
    L.active = false;
    if (voicedCount() >= MIN_SPEECH) closeClip(frames.length); else resetClip();
    try { node.port.onmessage = null; source.disconnect(); node.disconnect(); mute.disconnect(); } catch (e) { /* already gone */ }
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    ctx = stream = source = node = mute = null;
    L.on.level(0);
    L.on.change();
  }

  async function microphones() {
    try {
      return (await navigator.mediaDevices.enumerateDevices())
        .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d) => ({ id: d.deviceId, label: d.label }));
    } catch (e) { return []; }
  }

  L.preload = preload;
  L.start = start;
  L.stop = stop;
  L.microphones = microphones;
  L.working = () => pending.length > 0 || (L.busy && !peek); // early looks don't count
  L.level = level;
  root.BlitzListen = L;
})(typeof self !== 'undefined' ? self : this);
