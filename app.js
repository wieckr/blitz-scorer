/* Blitz Scorer: the page itself. State lives in localStorage on this device. */
(function () {
  'use strict';

  const P = window.BlitzParse;
  const KEY = 'blitz-scorer:v1';
  const COLORS = ['#ff6b6b', '#4dabf7', '#51cf66', '#ffd43b', '#cc5de8', '#ff922b', '#20c997', '#f783ac', '#a9e34b', '#748ffc'];
  const SCORE_MIN = -20; // ten Blitz cards left and nothing played
  const SCORE_MAX = 40;  // every card played
  const QUIET_MS = 4000; // silence before missing players are pointed out

  const $ = (sel, el) => (el || document).querySelector(sel);
  const app = $('#app');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const signed = (v) => (v > 0 ? '+' + v : v < 0 ? '\u2212' + Math.abs(v) : '0');
  const plain = (v) => (v < 0 ? '\u2212' + Math.abs(v) : String(v));
  const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
  const colorOf = (p) => COLORS[p.color % COLORS.length];
  const listNames = (ps) => {
    const n = ps.map((p) => p.name);
    return n.length <= 1 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  };

  /* ---------- state ---------- */

  function blank() {
    return { players: [], target: 75, rounds: [], draft: null, view: 'setup', started: false, nextId: 1, engine: 'device', micId: '' };
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && Array.isArray(s.players) && Array.isArray(s.rounds)) return Object.assign(blank(), s);
    } catch (e) { /* start fresh */ }
    return blank();
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* private mode: keep going in memory */ }
  }

  let S = load();
  const player = (id) => S.players.find((p) => p.id === id);
  // Players still in the game. Someone who has left keeps their score but is no
  // longer scored, ranked, or waited on.
  const active = () => S.players.filter((p) => !p.out);
  const sampleNames = () => { const n = active().map((p) => p.name); return [n[0] || 'Lindsey', n[1] || 'Rob']; };

  function totals(upTo) {
    const n = upTo === undefined ? S.rounds.length : upTo;
    const t = {};
    S.players.forEach((p) => { t[p.id] = 0; });
    for (let i = 0; i < n; i++) {
      for (const p of S.players) {
        const e = S.rounds[i].scores[p.id];
        if (e) t[p.id] += e.v;
      }
    }
    return t;
  }
  function ranks(t) {
    const r = {};
    const act = active();
    S.players.forEach((p) => { r[p.id] = 1 + act.filter((q) => t[q.id] > t[p.id]).length; });
    return r;
  }
  function winner() {
    const act = active();
    if (!act.length || !S.rounds.length) return null;
    const t = totals();
    const max = Math.max(...act.map((p) => t[p.id]));
    if (max < S.target) return null;
    return { top: act.filter((p) => t[p.id] === max), score: max };
  }
  function missing() {
    const d = S.draft;
    return d ? active().filter((p) => !d.scores[p.id]) : [];
  }

  /* ---------- round highlights ---------- */

  function highlights() {
    const n = S.rounds.length;
    if (!n) return [];
    const round = S.rounds[n - 1].scores;
    const now = totals(n), before = totals(n - 1);
    const rNow = ranks(now), rBefore = ranks(before);
    const act = active();
    const played = act.filter((p) => round[p.id]);
    const out = [];
    if (!played.length) return out;

    const blitzers = played.filter((p) => round[p.id].blitz);
    if (blitzers.length) out.push({ icon: '⚡', text: `${listNames(blitzers)} blitzed` });

    const best = Math.max(...played.map((p) => round[p.id].v));
    if (best > 0) {
      out.push({ icon: '🔥', text: `Best round: ${listNames(played.filter((p) => round[p.id].v === best))} with ${signed(best)}` });
    }

    const lead = act.filter((p) => rNow[p.id] === 1);
    const leadBefore = act.filter((p) => rBefore[p.id] === 1);
    let newLeader = null;
    if (n > 1 && lead.length === 1 && !(leadBefore.length === 1 && leadBefore[0].id === lead[0].id)) {
      newLeader = lead[0];
      const from = leadBefore.length === 1 ? ` from ${leadBefore[0].name}` : '';
      out.push({ icon: '👑', text: `${newLeader.name} takes the lead${from}` });
    }

    if (n > 1) {
      let climber = null, jump = 1;
      for (const p of act) {
        const d = rBefore[p.id] - rNow[p.id];
        if (d > jump && p !== newLeader) { climber = p; jump = d; }
      }
      if (climber) out.push({ icon: '📈', text: `${climber.name} climbed ${jump} places to ${ordinal(rNow[climber.id])}` });
    }

    const worst = Math.min(...played.map((p) => round[p.id].v));
    if (worst < 0) {
      out.push({ icon: '🧊', text: `Rough round: ${listNames(played.filter((p) => round[p.id].v === worst))} with ${signed(worst)}` });
    }

    if (!winner()) {
      const order = [...act].sort((a, b) => now[b.id] - now[a.id]);
      if (n > 1 && order.length > 1) {
        const gap = now[order[0].id] - now[order[1].id];
        if (gap === 0) out.push({ icon: '🤝', text: `${listNames(lead)} are tied for the lead` });
        else if (gap <= 3) out.push({ icon: '👀', text: `Only ${gap} between ${order[0].name} and ${order[1].name}` });
      }
      order.filter((p) => S.target - now[p.id] <= 10).slice(0, 2).forEach((p) => {
        out.push({ icon: '🎯', text: `${p.name} needs ${S.target - now[p.id]} to win` });
      });
    }
    return out.slice(0, 6);
  }

  /* ---------- views ---------- */

  function render() {
    if (S.view === 'score' && !S.draft) S.view = 'board';
    if (S.view !== 'setup' && S.players.length < 2) S.view = 'setup';
    if (S.view === 'setup') renderSetup();
    else if (S.view === 'score') renderScore();
    else renderBoard();
    if (S.view !== 'setup' && useDevice()) L.preload(); // so it is ready by the end of the first round
    paintVoice();
    window.scrollTo(0, 0);
  }

  function renderSetup() {
    const canStart = S.players.length >= 2;
    const a = S.players[0] ? S.players[0].name : 'Lindsey';
    const b = S.players[1] ? S.players[1].name : 'Rob';
    app.innerHTML = `
      <header class="hero">
        <h1>Blitz Scorer</h1>
        <p>Shout your scores. The app keeps the tally.</p>
      </header>
      <section class="card">
        <h2>Players</h2>
        <ul class="roster">${S.players.map((p) => `
          <li style="--c:${colorOf(p)}"${p.out ? ' class="out"' : ''}>
            <span class="dot"></span>
            <input class="rename" data-pid="${p.id}" value="${esc(p.name)}" aria-label="Player name" maxlength="20" autocomplete="off">
            ${S.started ? `<button class="chip" data-act="toggle-out" data-pid="${p.id}">${p.out ? 'Rejoin' : 'Leave game'}</button>` : ''}
            <button class="icon" data-act="remove-player" data-pid="${p.id}" aria-label="Remove ${esc(p.name)}">✕</button>
            ${p.aliases.length ? `<div class="aliases">Also heard as ${p.aliases.map((al) => `<button class="chip" data-act="remove-alias" data-pid="${p.id}" data-alias="${esc(al)}" aria-label="Forget ${esc(al)}">${esc(al)} ✕</button>`).join('')}</div>` : ''}
          </li>`).join('')}
        </ul>
        ${S.started ? '<p class="sub note"><b>Leave game</b> keeps a player’s score in the standings and stops waiting on them each round. ✕ removes them and their scores.</p>' : ''}
        <form class="add" data-form="add-player">
          <input name="name" placeholder="Add a player" maxlength="20" autocomplete="off" enterkeyhint="done" aria-label="New player name">
          <button>Add</button>
        </form>
      </section>
      <section class="card inline">
        <h2><label for="target">Play to</label></h2>
        <input id="target" class="target" type="number" inputmode="numeric" min="1" max="999" value="${S.target}">
      </section>
      <section class="card how">
        <h2>Scoring a round</h2>
        <ol>
          <li>When the round ends, tap <b>Score round</b>.</li>
          <li>Everyone shouts a name and a score: “${esc(a)} six”, “${esc(b)} negative seven”. Add “blitz” if you blitzed.</li>
          <li>Check your tile. Shout again or tap it to fix the number.</li>
          <li>Prefer typing? Tap <b>Enter scores by hand</b> for a list with a score box per player.</li>
          <li>Tap <b>Show standings</b>.</li>
        </ol>
        ${canListen() ? '' : '<p class="warn">This browser can’t listen. Open the page in Chrome or Safari for voice. Tapping and typing scores still work here.</p>'}
      </section>
      <footer class="actions">
        ${canStart ? '' : '<p class="status">Add at least two players.</p>'}
        <button class="primary big" data-act="${S.started ? 'to-board' : 'start'}" ${canStart ? '' : 'disabled'}>${S.started ? 'Back to the game' : 'Start game'}</button>
      </footer>`;
  }

  function renderBoard() {
    const n = S.rounds.length;
    const t = totals(), r = ranks(t);
    const rPrev = n > 1 ? ranks(totals(n - 1)) : null;
    const last = n ? S.rounds[n - 1].scores : {};
    const order = [...S.players].sort((x, y) => (x.out ? 1 : 0) - (y.out ? 1 : 0) || t[y.id] - t[x.id] || S.players.indexOf(x) - S.players.indexOf(y));
    const win = winner();
    const scale = Math.max(S.target, ...S.players.map((p) => t[p.id]));
    const notes = highlights();
    const inProgress = S.draft && !S.draft.fixing;

    let banner = '';
    if (win && win.top.length === 1) banner = `<section class="banner">🏆 ${esc(win.top[0].name)} wins with ${plain(win.score)}</section>`;
    else if (win) banner = `<section class="banner">🏆 ${esc(listNames(win.top))} are tied on ${plain(win.score)}. Play one more round.</section>`;
    const over = win && win.top.length === 1;

    app.innerHTML = `
      <header class="top">
        <div>
          <h1>${n ? `After round ${n}` : 'Ready to play'}</h1>
          <p class="sub">First to ${S.target} wins<span id="voice"></span></p>
        </div>
        <button class="icon" data-act="menu" aria-label="Menu">☰</button>
      </header>
      ${banner}
      ${notes.length ? `<ul class="notes">${notes.map((h) => `<li><span aria-hidden="true">${h.icon}</span> ${esc(h.text)}</li>`).join('')}</ul>` : ''}
      <ol class="standings">${order.map((p) => {
        const e = p.out ? null : last[p.id];
        const move = rPrev && !p.out ? rPrev[p.id] - r[p.id] : 0;
        const medal = n && !p.out && r[p.id] <= 3 ? ` medal-${r[p.id]}` : '';
        return `
        <li class="row${medal}${p.out ? ' out' : ''}" style="--c:${colorOf(p)}">
          <span class="rank">${p.out ? '–' : r[p.id]}</span>
          <span class="who">
            <span class="name">${esc(p.name)}</span>
            ${p.out ? '<span class="badge left">Left</span>' : ''}
            ${e && e.blitz ? '<span class="badge">Blitz</span>' : ''}
            ${move > 0 ? `<span class="move up">▲${move}</span>` : move < 0 ? `<span class="move down">▼${-move}</span>` : ''}
          </span>
          <span class="delta ${e ? (e.v > 0 ? 'pos' : e.v < 0 ? 'neg' : '') : ''}">${e ? signed(e.v) : ''}</span>
          <span class="total ${t[p.id] < 0 ? 'neg' : ''}">${plain(t[p.id])}</span>
          <span class="bar"><span style="width:${(Math.max(0, t[p.id]) / scale * 100).toFixed(1)}%"></span>${scale > S.target ? `<i style="left:${(S.target / scale * 100).toFixed(1)}%"></i>` : ''}</span>
        </li>`;
      }).join('')}
      </ol>
      <footer class="actions">
        ${over
          ? `<button class="primary big" data-act="new-game-now">New game</button>
             <div class="pair"><button data-act="score">Keep playing</button><button data-act="fix">Fix round ${n}</button></div>`
          : `<button class="primary big" data-act="score" ${active().length ? '' : 'disabled'}>${inProgress ? `Continue scoring round ${n + 1}` : `🎙 Score round ${n + 1}`}</button>
             ${n && !inProgress ? `<button data-act="fix">Fix round ${n}</button>` : ''}`}
      </footer>`;
  }

  // Says where the speech model is at, since the first download takes a while.
  function paintVoice() {
    const el = $('#voice');
    if (!el) return;
    const m = L.model;
    el.textContent = !L.supported || S.engine === 'browser' ? ''
      : m.state === 'loading' ? ` · Voice model downloading${m.pct ? ` ${m.pct}%` : ''}${m.mb ? ` of ${m.mb} MB` : ''}`
      : m.state === 'ready' ? ' · Voice ready'
      : m.state === 'failed' ? ' · Voice model unavailable' : '';
  }

  function renderScore() {
    const d = S.draft;
    const n = S.rounds.length + 1;
    const [a, b] = sampleNames();
    app.innerHTML = `
      <header class="top">
        <div>
          <h1>${d.fixing ? 'Fixing round' : 'Round'} ${n}</h1>
          <p class="sub" id="score-sub"></p>
        </div>
        <button class="ghost" data-act="leave-score">${d.fixing ? 'Cancel' : 'Standings'}</button>
      </header>
      <section class="listen" id="listen">
        <button class="mic" id="mic" data-act="mic"></button>
        <div class="meter" id="meter-wrap" hidden><i id="meter"></i></div>
        <p class="heard" id="heard" aria-live="polite"></p>
      </section>
      <section class="tiles" id="tiles"></section>
      <ol class="entries" id="entries"></ol>
      <section class="unassigned" id="unassigned"></section>
      <button id="mode" data-act="toggle-manual"></button>
      <footer class="actions">
        <p class="status" id="status"></p>
        <button class="primary big" id="finish" data-act="finish">Show standings</button>
      </footer>`;
    if (d.manual) renderEntries();
    paintScore();
  }

  // The by-hand list: one row per player with a score box. Built once per visit
  // so typing never loses focus; paintScore only refreshes the notes beside it.
  function renderEntries() {
    const d = S.draft;
    $('#entries').innerHTML = active().map((p) => {
      const e = d.scores[p.id];
      return `
        <li class="entry" style="--c:${colorOf(p)}" data-pid="${p.id}">
          <div class="ewho">
            <label class="ename" for="in-${p.id}">${esc(p.name)}</label>
            <span class="enote"></span>
          </div>
          <button class="esign" data-act="entry-sign" aria-label="Plus or minus for ${esc(p.name)}">±</button>
          <input class="escore" id="in-${p.id}" inputmode="numeric" maxlength="3" enterkeyhint="next" autocomplete="off" placeholder="–" value="${e ? e.v : ''}">
          <button class="eblitz" data-act="entry-blitz" aria-pressed="${e && e.blitz ? 'true' : 'false'}" aria-label="Blitz for ${esc(p.name)}">Blitz</button>
        </li>`;
    }).join('');
  }

  // Reads one row of the by-hand list into the round.
  function readEntry(row) {
    const d = S.draft;
    const input = $('.escore', row);
    const raw = input.value.replace(/[\u2212\u2013]/g, '-');
    const neg = raw.trim().startsWith('-');
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    const clean = (neg ? '-' : '') + digits;
    if (clean !== input.value) input.value = clean;
    if (digits === '') delete d.scores[row.dataset.pid];
    else {
      d.scores[row.dataset.pid] = {
        v: parseInt(digits, 10) * (neg ? -1 : 1) || 0,
        blitz: $('.eblitz', row).getAttribute('aria-pressed') === 'true',
        src: 'manual', flag: null, heard: null,
      };
    }
    save();
    paintScore();
  }

  const MIC_LABEL = {
    unsupported: 'Voice isn’t available in this browser',
    off: '🎙 Tap to listen',
    starting: 'Starting the microphone…',
    on: '<span class="live"></span> Listening. Tap to pause',
    blocked: 'The microphone is blocked. Allow it in the browser’s site settings, then tap to retry',
    nomic: 'No microphone found. Tap to retry',
    offline: 'Voice needs an internet connection. Tap to retry',
    error: 'Voice stopped. Tap to retry',
    nomodel: 'The voice model couldn’t load. Check the connection and reload, or enter scores by hand',
  };
  function micLabel() {
    if (mic.state === 'on' && useDevice() && L.model.state === 'loading') {
      return `<span class="live"></span> Recording. Getting the voice model ready${L.model.pct ? ` (${L.model.pct}%)` : ''}…`;
    }
    return MIC_LABEL[mic.state];
  }

  // Refreshes the parts of the scoring screen that change while people talk.
  function paintScore() {
    const d = S.draft;
    if (S.view !== 'score' || !d || !$('#tiles')) return;
    const t = totals();
    const need = missing();
    const device = useDevice();
    const working = device && L.model.state === 'ready' && L.working();
    const lastSound = device ? Math.max(mic.lastHeard, L.lastSpeech) : mic.lastHeard;
    const quiet = mic.state === 'on' && !working && Object.keys(d.scores).length > 0 && Date.now() - lastSound > QUIET_MS;

    const manual = !!d.manual;
    $('#score-sub').textContent = manual ? 'Type a score for each player' : 'Tap a tile to enter or fix a score';
    $('#listen').hidden = manual;
    $('#tiles').hidden = manual;
    $('#entries').hidden = !manual;
    $('#mode').textContent = manual ? '🎙 Back to voice' : '⌨ Enter scores by hand';
    $('#mode').hidden = manual && !canListen();

    const micBtn = $('#mic');
    micBtn.innerHTML = micLabel();
    micBtn.className = 'mic ' + mic.state;
    micBtn.disabled = mic.state === 'unsupported' || mic.state === 'nomodel';
    $('#meter-wrap').hidden = !(mic.state === 'on' && useDevice());

    const [a, b] = sampleNames();
    $('#heard').textContent = working
      ? (mic.text ? `Heard: “${mic.text}” · working on more…` : 'Working out what was said…')
      : mic.text ? `Heard: “${mic.text}”` : `Say “${a} six” or “${b} negative seven blitz”`;

    if (manual) {
      document.querySelectorAll('#entries .entry').forEach((row) => {
        const e = d.scores[row.dataset.pid];
        const note = $('.enote', row);
        note.textContent = e && e.flag ? e.flag : `Total ${plain(t[row.dataset.pid] + (e ? e.v : 0))}`;
        note.classList.toggle('flag', !!(e && e.flag));
        $('.escore', row).classList.toggle('neg', !!e && e.v < 0);
      });
    } else $('#tiles').innerHTML = active().map((p) => {
      const e = d.scores[p.id];
      const pv = e ? null : prov[p.id];
      const shown = e || pv;
      const cls = ['tile', e ? 'filled' : pv ? 'prov' : 'empty'];
      if (e && e.flag) cls.push('flag');
      if (!shown && quiet) cls.push('need');
      let note;
      if (e && e.flag) note = `${esc(e.flag)} · tap to check`;
      else if (shown) note = `Total ${plain(t[p.id] + shown.v)}`;
      else note = quiet ? 'Still needed' : `Total ${plain(t[p.id])}`;
      return `
        <button class="${cls.join(' ')}" style="--c:${colorOf(p)}" data-act="edit" data-pid="${p.id}">
          <span class="tname">${esc(p.name)}${shown && shown.blitz ? ' <span class="badge">Blitz</span>' : ''}</span>
          <span class="tscore ${shown && shown.v < 0 ? 'neg' : ''}">${shown ? signed(shown.v) : '–'}</span>
          <span class="tnote">${note}</span>
        </button>`;
    }).join('');

    $('#unassigned').innerHTML = d.unassigned.length
      ? `<p>Not sure who said these. Tap one to give it to a player.</p>` + d.unassigned.map((u, i) => `
          <button class="chip" data-act="assign" data-idx="${i}">“${esc(u.heard)}” ${signed(u.value)}${u.blitz ? ' ⚡' : ''}</button>`).join('')
      : '';

    const flagged = active().some((p) => d.scores[p.id] && d.scores[p.id].flag);
    $('#status').textContent = need.length
      ? `Waiting on ${listNames(need)}`
      : flagged ? 'Everyone is in. Check the amber tiles.' : 'Everyone is in.';
    $('#finish').disabled = need.length > 0;
  }

  /* ---------- hearing scores ---------- */

  // Two ways to listen. "device" records the table and runs a speech model in
  // this browser (listen.js); it hears a group far better. "browser" is the
  // browser's own recognition, kept as a fallback.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const L = window.BlitzListen;
  let deviceFailed = false;
  const useDevice = () => L.supported && !deviceFailed && (S.engine !== 'browser' || !SR);
  const canListen = () => useDevice() || !!SR;
  const carryMs = () => (useDevice() ? 8000 : 3000); // clips arrive further apart than live phrases
  const mic = { state: canListen() ? 'off' : 'unsupported', want: false, rec: null, startedAt: 0, quickEnds: 0, text: '', lastHeard: 0 };
  let prov = {};      // scores from speech that is still being recognised
  let carry = null;   // words heard after the last score, in case the number comes next
  let lastEntry = null;

  function carryText() {
    return carry && Date.now() - carry.at < carryMs() ? carry.words.join(' ') + ' ' : '';
  }

  function startListening() {
    if (useDevice()) { startDevice(); return; }
    if (!SR) return;
    mic.want = true;
    if (mic.rec) return;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.maxAlternatives = 3;
    rec.onstart = () => { mic.state = 'on'; mic.startedAt = Date.now(); mic.lastHeard = Date.now(); paintScore(); };
    rec.onresult = onResult;
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { mic.want = false; mic.state = 'blocked'; }
      else if (e.error === 'audio-capture') { mic.want = false; mic.state = 'nomic'; }
      else if (e.error === 'network') { mic.want = false; mic.state = 'offline'; }
      // "no-speech" and "aborted" are routine; onend restarts the recogniser.
    };
    rec.onend = () => {
      mic.rec = null;
      prov = {};
      if (mic.want && S.view === 'score') {
        // Browsers stop listening after a pause. Start again, unless it keeps failing at once.
        mic.quickEnds = Date.now() - mic.startedAt < 1500 ? mic.quickEnds + 1 : 0;
        if (mic.quickEnds >= 4) { mic.want = false; mic.state = 'error'; }
        else setTimeout(() => { if (mic.want && !mic.rec && S.view === 'score') startListening(); }, 300);
      } else if (mic.state === 'on' || mic.state === 'starting') {
        mic.state = 'off';
      }
      paintScore();
    };
    mic.rec = rec;
    mic.state = 'starting';
    mic.startedAt = Date.now();
    try { rec.start(); } catch (err) { mic.rec = null; mic.want = false; mic.state = 'error'; }
    paintScore();
  }

  function startDevice() {
    mic.want = true;
    if (L.active || mic.state === 'starting') return;
    mic.state = 'starting';
    paintScore();
    const names = 'Dutch Blitz scores. ' + active().map((p) => p.name).join(', ') + '.';
    L.start({ deviceId: S.micId, names }).then(() => {
      if (!mic.want || S.view !== 'score') {
        L.stop(); // paused or left while the microphone was opening
        if (mic.state === 'starting') mic.state = 'off';
      } else {
        mic.state = 'on';
        mic.lastHeard = Date.now();
      }
      paintScore();
    }).catch((e) => {
      const n = e && e.name;
      mic.want = false;
      mic.state = n === 'NotAllowedError' || n === 'SecurityError' ? 'blocked' : n === 'NotFoundError' ? 'nomic' : 'error';
      paintScore();
    });
  }

  L.on.text = (text) => {
    if (S.view !== 'score' || !S.draft || S.draft.manual) return;
    mic.lastHeard = Date.now();
    prov = {};
    hear([text]);
    paintScore();
  };
  L.on.partial = (text) => {
    // An early read of a clip still being recorded: show it, but don't record it yet.
    if (S.view !== 'score' || !S.draft || S.draft.manual) return;
    prov = {};
    for (const en of P.parse(carryText() + text, active()).entries) {
      if (en.player) prov[en.player.id] = { v: en.value, blitz: en.blitz };
    }
    mic.text = text;
    paintScore();
  };
  L.on.level = (v) => {
    const bar = $('#meter');
    if (bar) bar.style.width = Math.round(v * 100) + '%';
  };
  L.on.change = () => {
    if (L.model.state === 'failed' && !deviceFailed) {
      // The speech model couldn't load. Carry on with the browser's recognition if it has one.
      const wanted = mic.want;
      deviceFailed = true;
      if (L.active) L.stop();
      mic.want = false;
      mic.state = SR ? 'off' : 'nomodel';
      if (wanted && SR && S.view === 'score') startListening();
    }
    if (S.view === 'score') paintScore();
    else if (S.view === 'board') paintVoice();
  };

  function stopListening() {
    mic.want = false;
    mic.quickEnds = 0;
    if (L.active) L.stop();
    if (mic.rec) { try { mic.rec.stop(); } catch (e) { /* already stopped */ } }
    if (mic.state === 'on' || mic.state === 'starting') mic.state = 'off';
    prov = {};
  }

  function onResult(e) {
    if (S.view !== 'score' || !S.draft) return;
    mic.lastHeard = Date.now();
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) {
        const alts = [];
        for (let k = 0; k < r.length; k++) alts.push(r[k].transcript);
        hear(alts);
      } else {
        interim += r[0].transcript + ' ';
      }
    }
    interim = interim.trim();
    prov = {};
    if (interim) {
      mic.text = interim;
      for (const en of P.parse(carryText() + interim, active()).entries) {
        if (en.player) prov[en.player.id] = { v: en.value, blitz: en.blitz };
      }
    }
    paintScore();
  }

  // Takes one finished phrase (with the recogniser's alternative guesses) and records its scores.
  function hear(alts) {
    const d = S.draft;
    if (!d) return;
    const prefix = carryText();
    const res = P.pickBest(alts.map((x) => prefix + x), active());
    mic.text = String(alts[0]).trim();
    if (res.leadingBlitz && lastEntry && Date.now() - lastEntry.at < carryMs() + 2000 && d.scores[lastEntry.id]) {
      d.scores[lastEntry.id].blitz = true;
    }
    res.entries.forEach(record);
    const need = missing();
    if (need.length === 1 && d.unassigned.length === 1) {
      // One player left and one score nobody claimed: assume they go together, and say so.
      const u = d.unassigned.pop();
      d.scores[need[0].id] = { v: u.value, blitz: u.blitz, src: 'voice', flag: `Heard “${u.heard}”`, heard: null };
    }
    carry = res.trailing.length ? { words: res.trailing.slice(-3), at: Date.now() } : null;
    save();
  }

  function record(en) {
    const d = S.draft;
    let p = en.player, flag = null, learn = true;

    if (!p) {
      if (!en.heard) return; // a bare number with no name is ignored
      const need = missing();
      if (need.length === 1) {
        // One player left and one unrecognised name: assume they go together, and say so.
        p = need[0];
        flag = `Heard “${en.heard}”`;
        learn = false;
      } else {
        if (!d.unassigned.some((u) => u.heard === en.heard && u.value === en.value)) {
          d.unassigned.push({ heard: en.heard, value: en.value, blitz: en.blitz });
          if (d.unassigned.length > 6) d.unassigned.shift();
        }
        return;
      }
    }

    const cur = d.scores[p.id];
    if (cur && cur.src === 'manual') return; // a typed or tapped score wins over speech
    if (en.value > SCORE_MAX || en.value < SCORE_MIN) flag = 'Unusual score';
    else if (!flag && en.score < P.STRONG) flag = `Heard “${en.heard}”`;
    else if (!flag && cur && cur.v !== en.value) flag = `Was ${signed(cur.v)}`;

    d.scores[p.id] = {
      v: en.value,
      blitz: en.blitz || !!(cur && cur.v === en.value && cur.blitz),
      src: 'voice',
      flag,
      heard: learn && en.score < 1 ? en.heard : null,
    };
    lastEntry = { id: p.id, at: Date.now() };
  }

  function learnAlias(p, heard) {
    const n = P.norm(heard);
    if (n.length < 2 || P.norm(p.name) === n || p.aliases.includes(n)) return;
    if (P.parse(n, []).entries.length) return; // the word itself reads as a number
    S.players.forEach((q) => { q.aliases = q.aliases.filter((x) => x !== n); });
    p.aliases.push(n);
    if (p.aliases.length > 8) p.aliases.shift();
  }

  /* ---------- round flow ---------- */

  function startScoring() {
    if (!S.draft) S.draft = { scores: {}, unassigned: [], fixing: false, manual: !canListen() };
    S.view = 'score';
    mic.text = '';
    carry = null;
    lastEntry = null;
    save();
    render();
    if (!S.draft.fixing && !S.draft.manual) startListening();
  }

  function fixLastRound() {
    if (!S.rounds.length) return;
    const original = S.rounds.pop();
    const scores = {};
    for (const p of active()) {
      const e = original.scores[p.id];
      if (e) scores[p.id] = { v: e.v, blitz: !!e.blitz, src: 'manual', flag: null, heard: null };
    }
    S.draft = { scores, unassigned: [], fixing: true, manual: true, original };
    S.view = 'score';
    mic.text = '';
    save();
    render();
  }

  function leaveScoring() {
    stopListening();
    const d = S.draft;
    if (d && d.fixing) { S.rounds.push(d.original); S.draft = null; }
    else if (d && !Object.keys(d.scores).length && !d.unassigned.length) S.draft = null;
    S.view = 'board';
    save();
    render();
  }

  function finishRound() {
    const d = S.draft;
    if (!d || missing().length) return;
    const scores = {};
    if (d.fixing) {
      // Keep that round's scores for anyone who has since left the game.
      for (const id in d.original.scores) if (player(id) && player(id).out) scores[id] = d.original.scores[id];
    }
    for (const p of active()) {
      const e = d.scores[p.id];
      scores[p.id] = { v: e.v, blitz: !!e.blitz };
      if (e.src === 'voice' && e.heard) learnAlias(p, e.heard); // the name was close and nobody corrected it
    }
    stopListening();
    S.rounds.push({ scores });
    S.draft = null;
    S.view = 'board';
    save();
    render();
  }

  function newGame() {
    stopListening();
    S.rounds = [];
    S.draft = null;
    S.started = true;
    S.view = 'board';
    save();
    render();
  }

  /* ---------- number pad ---------- */

  const pad = { pid: null, digits: '', neg: false, blitz: false, fresh: true, signSet: false };

  function openPad(pid) {
    const e = S.draft.scores[pid];
    pad.pid = pid;
    pad.digits = e ? String(Math.abs(e.v)) : '';
    pad.neg = e ? e.v < 0 : false;
    pad.blitz = e ? !!e.blitz : false;
    pad.fresh = true;
    pad.signSet = false;
    paintPad();
    $('#pad').showModal();
  }
  function paintPad() {
    const p = player(pad.pid);
    if (!p) return;
    const has = pad.digits !== '';
    const v = has ? parseInt(pad.digits, 10) * (pad.neg ? -1 : 1) : 0;
    $('#pad-name').textContent = p.name;
    $('#pad-name').style.setProperty('--c', colorOf(p));
    $('#pad-value').textContent = has ? signed(v) : pad.neg ? '\u2212' : '–';
    $('#pad-value').className = v < 0 || (!has && pad.neg) ? 'neg' : '';
    $('#pad-total').textContent = has ? `Total ${plain(totals()[p.id] + v)}` : 'No score yet';
    $('#pad-blitz').setAttribute('aria-pressed', String(pad.blitz));
  }
  function padKey(k) {
    if (k === 'sign') { pad.neg = !pad.neg; pad.signSet = true; }
    else if (k === 'blitz') pad.blitz = !pad.blitz;
    else if (k === 'back') { pad.digits = pad.fresh ? '' : pad.digits.slice(0, -1); pad.fresh = false; }
    else if (k === 'clear') { pad.digits = ''; pad.neg = false; pad.blitz = false; pad.fresh = false; }
    else if (k === 'done') return padDone();
    else if (k === 'out') {
      const p = player(pad.pid);
      if (p) { p.out = true; if (S.draft) delete S.draft.scores[p.id]; save(); }
      $('#pad').close();
      render();
      return;
    }
    else if (/^\d$/.test(k)) {
      // The first digit replaces the old score, sign included, unless ± was pressed first.
      if (pad.fresh) { pad.digits = ''; pad.fresh = false; if (!pad.signSet) pad.neg = false; }
      if (pad.digits.length < 2) pad.digits = String(parseInt(pad.digits + k, 10));
    }
    paintPad();
  }
  function padDone() {
    const d = S.draft;
    if (d) {
      if (pad.digits === '') delete d.scores[pad.pid];
      else {
        const v = parseInt(pad.digits, 10) * (pad.neg ? -1 : 1);
        d.scores[pad.pid] = { v: v || 0, blitz: pad.blitz, src: 'manual', flag: null, heard: null };
      }
      save();
    }
    $('#pad').close();
    paintScore();
  }

  /* ---------- other dialogs ---------- */

  function openAssign(idx) {
    const u = S.draft.unassigned[idx];
    if (!u) return;
    const need = missing();
    const rest = active().filter((p) => !need.includes(p));
    const btn = (p) => `<button style="--c:${colorOf(p)}" data-act="assign-to" data-idx="${idx}" data-pid="${p.id}"><span class="dot"></span>${esc(p.name)}</button>`;
    $('#assign').innerHTML = `
      <h2>Who said “${esc(u.heard)}” ${signed(u.value)}?</h2>
      <div class="choices">${need.map(btn).join('')}</div>
      ${rest.length && need.length ? '<p class="sub">Already scored</p>' : ''}
      <div class="choices">${rest.map(btn).join('')}</div>
      <div class="pair"><button data-act="drop-unassigned" data-idx="${idx}">Nobody, ignore it</button><button data-act="close">Cancel</button></div>`;
    $('#assign').showModal();
  }

  function openMenu(confirming) {
    $('#menu').innerHTML = confirming
      ? `<h2>Start a new game?</h2>
         <p class="sub">The scores from this game are cleared. The players stay.</p>
         <div class="stack"><button class="primary" data-act="new-game-now">Start a new game</button><button data-act="close">Keep this game</button></div>`
      : `<h2>Menu</h2>
         <div class="stack">
           <button data-act="history">Round-by-round scores</button>
           <button data-act="players">Players and target</button>
           <button data-act="new-game">New game</button>
         </div>
         <div class="settings">
           ${L.supported && SR ? `<label>Voice
             <select id="engine">
               <option value="device"${S.engine !== 'browser' ? ' selected' : ''}>On this device (best for groups)</option>
               <option value="browser"${S.engine === 'browser' ? ' selected' : ''}>Browser’s own (needs internet)</option>
             </select></label>` : ''}
           ${L.supported ? `<label>Microphone
             <select id="micpick"><option value="">System default</option></select></label>` : ''}
         </div>
         <div class="stack"><button data-act="close">Close</button></div>`;
    if (!confirming && L.supported) {
      L.microphones().then((list) => {
        const pick = $('#micpick');
        if (!pick) return;
        list.forEach((m, i) => {
          const o = document.createElement('option');
          o.value = m.id;
          o.textContent = m.label || `Microphone ${i + 1}`;
          pick.appendChild(o);
        });
        pick.value = list.some((m) => m.id === S.micId) ? S.micId : '';
      });
    }
    if (!$('#menu').open) $('#menu').showModal();
  }

  function openHistory() {
    const t = totals();
    $('#history').innerHTML = `
      <h2>Round-by-round scores</h2>
      ${S.rounds.length ? `<div class="scroll"><table>
        <thead><tr><th></th>${S.players.map((p) => `<th style="--c:${colorOf(p)}">${esc(p.name)}${p.out ? ' (left)' : ''}</th>`).join('')}</tr></thead>
        <tbody>${S.rounds.map((r, i) => `<tr><th>${i + 1}</th>${S.players.map((p) => {
          const e = r.scores[p.id];
          return `<td class="${e && e.v < 0 ? 'neg' : ''}">${e ? signed(e.v) + (e.blitz ? ' ⚡' : '') : ''}</td>`;
        }).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr><th>Total</th>${S.players.map((p) => `<td class="${t[p.id] < 0 ? 'neg' : ''}">${plain(t[p.id])}</td>`).join('')}</tr></tfoot>
      </table></div>` : '<p class="sub">No rounds scored yet.</p>'}
      <div class="stack"><button data-act="close">Close</button></div>`;
    $('#history').showModal();
  }

  function closeDialogs() {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  }

  /* ---------- events ---------- */

  const ACTIONS = {
    start() { S.started = true; S.view = 'board'; save(); render(); },
    'to-board'() { S.view = 'board'; save(); render(); },
    'remove-player'(el) {
      const id = el.dataset.pid;
      S.players = S.players.filter((p) => p.id !== id);
      if (S.draft) delete S.draft.scores[id];
      save(); render();
    },
    'toggle-out'(el) {
      const p = player(el.dataset.pid);
      if (!p) return;
      p.out = !p.out;
      if (p.out && S.draft) delete S.draft.scores[p.id];
      save(); render();
    },
    'remove-alias'(el) {
      const p = player(el.dataset.pid);
      if (p) p.aliases = p.aliases.filter((x) => x !== el.dataset.alias);
      save(); render();
    },
    menu() { openMenu(false); },
    history() { closeDialogs(); openHistory(); },
    players() { closeDialogs(); stopListening(); S.view = 'setup'; save(); render(); },
    'new-game'() { openMenu(true); },
    'new-game-now'() { closeDialogs(); newGame(); },
    close() { closeDialogs(); },
    score() { startScoring(); },
    fix() { fixLastRound(); },
    'leave-score'() { leaveScoring(); },
    finish() { finishRound(); },
    mic() {
      if (mic.state === 'on' || mic.state === 'starting') stopListening();
      else { mic.quickEnds = 0; startListening(); }
      paintScore();
    },
    edit(el) { openPad(el.dataset.pid); },
    'toggle-manual'() {
      const d = S.draft;
      d.manual = !d.manual;
      if (d.manual) { stopListening(); renderEntries(); }
      save();
      paintScore();
      if (d.manual) {
        const first = [...document.querySelectorAll('.escore')].find((i) => i.value === '');
        if (first) first.focus();
      } else if (!d.fixing) startListening();
    },
    'entry-sign'(el) {
      const row = el.closest('.entry'), input = $('.escore', row);
      input.value = input.value.startsWith('-') ? input.value.slice(1) : '-' + input.value;
      readEntry(row);
      if (input.value === '-') input.focus(); // sign first, number next
    },
    'entry-blitz'(el) {
      el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true'));
      readEntry(el.closest('.entry'));
    },
    assign(el) { openAssign(+el.dataset.idx); },
    'assign-to'(el) {
      const d = S.draft, u = d.unassigned[+el.dataset.idx], p = player(el.dataset.pid);
      if (u && p) {
        d.scores[p.id] = { v: u.value, blitz: u.blitz, src: 'manual', flag: null, heard: null };
        learnAlias(p, u.heard);
        d.unassigned.splice(+el.dataset.idx, 1);
        save();
        if (d.manual) renderEntries();
      }
      closeDialogs(); paintScore();
    },
    'drop-unassigned'(el) {
      S.draft.unassigned.splice(+el.dataset.idx, 1);
      save(); closeDialogs(); paintScore();
    },
  };

  document.addEventListener('click', (ev) => {
    const key = ev.target.closest('[data-pad]');
    if (key) { padKey(key.dataset.pad); return; }
    const el = ev.target.closest('[data-act]');
    if (el && !el.disabled && ACTIONS[el.dataset.act]) { ACTIONS[el.dataset.act](el); keepAwake(); return; }
    if (ev.target.tagName === 'DIALOG') ev.target.close(); // a tap on the backdrop
  });

  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest('[data-form]');
    if (!form) return;
    ev.preventDefault();
    if (form.dataset.form === 'add-player') {
      const name = form.elements.name.value.trim().replace(/\s+/g, ' ');
      if (!name) return;
      if (S.players.some((p) => P.norm(p.name) === P.norm(name))) { form.elements.name.select(); return; }
      const used = new Set(S.players.map((p) => p.color));
      let color = 0;
      while (used.has(color) && color < COLORS.length) color++;
      S.players.push({ id: 'p' + S.nextId++, name, aliases: [], color });
      save(); render();
      $('[data-form="add-player"] input').focus();
    }
  });

  document.addEventListener('input', (ev) => {
    if (ev.target.classList.contains('escore') && S.draft) readEntry(ev.target.closest('.entry'));
  });

  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.classList.contains('rename')) {
      const p = player(el.dataset.pid);
      const name = el.value.trim().replace(/\s+/g, ' ');
      if (p && name) p.name = name;
      save(); render();
    } else if (el.id === 'engine') {
      stopListening();
      S.engine = el.value;
      if (el.value === 'device') deviceFailed = L.model.state === 'failed';
      mic.state = canListen() ? 'off' : 'unsupported';
      save();
      if (useDevice()) L.preload();
      if (S.view === 'score') paintScore(); else paintVoice();
    } else if (el.id === 'micpick') {
      const listening = mic.want;
      stopListening();
      S.micId = el.value;
      save();
      if (listening && S.view === 'score') setTimeout(startListening, 200); else if (S.view === 'score') paintScore();
    } else if (el.id === 'target') {
      const v = parseInt(el.value, 10);
      S.target = v > 0 && v < 1000 ? v : 75;
      el.value = S.target;
      save();
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.classList && ev.target.classList.contains('escore')) {
      ev.preventDefault();
      const boxes = [...document.querySelectorAll('.escore')];
      const next = boxes[boxes.indexOf(ev.target) + 1];
      if (next) { next.focus(); next.select(); } else ev.target.blur();
      return;
    }
    if (!$('#pad').open || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const k = /^\d$/.test(ev.key) ? ev.key
      : ev.key === '-' ? 'sign'
      : ev.key === 'Backspace' ? 'back'
      : ev.key === 'Enter' ? 'done'
      : ev.key.toLowerCase() === 'b' ? 'blitz' : null;
    if (k) { ev.preventDefault(); padKey(k); }
  });

  // Point out missing players once the table has gone quiet.
  setInterval(() => { if (S.view === 'score' && mic.state === 'on' && !$('#pad').open) paintScore(); }, 1000);

  let wake = null;
  async function keepAwake() {
    try {
      if ('wakeLock' in navigator && !wake && document.visibilityState === 'visible') {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener('release', () => { wake = null; });
      }
    } catch (e) { /* not allowed right now; try again on the next tap */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') keepAwake();
    else if (mic.want) { stopListening(); paintScore(); }
  });

  render();
})();
