/* Blitz Scorer: turns heard text such as "lindsey six rob negative seven blitz"
   into score entries. Pure functions with no DOM, so they can be tested in Node. */
(function (root) {
  'use strict';

  const ONES = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
    seventeen: 17, eighteen: 18, nineteen: 19,
  };
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };

  // Words a recogniser often writes in place of a spoken number. They only count
  // as a number straight after a name on the roster or after "negative"/"minus".
  const SOUNDS_LIKE = {
    to: 2, too: 2, tu: 2, for: 4, fore: 4, ate: 8, won: 1, wan: 1, oh: 0, o: 0,
    nil: 0, nothing: 0, none: 0, sex: 6, sicks: 6, sax: 6, nein: 9, tin: 10, tan: 10,
    free: 3, tree: 3, fife: 5, hive: 5, heaven: 7,
  };

  const NEG = new Set(['negative', 'negatives', 'minus', 'neg']);
  const POS = new Set(['plus', 'positive']);
  const BLITZ = new Set([
    'blitz', 'blitzed', 'blitzes', 'blitzer', 'blitzing', 'blits', 'bliss', 'blitze',
    'glitz', 'blintz', 'blitzkrieg',
  ]);

  // Small talk that is never part of a name.
  const FILLER = new Set([
    'and', 'got', 'get', 'gets', 'has', 'had', 'have', 'is', 'was', 'with', 'at', 'a', 'an',
    'the', 'um', 'uh', 'er', 'i', "i'm", 'im', 'me', 'my', 'mine', 'scored', 'score', 'scores',
    'points', 'point', 'pts', 'okay', 'ok', 'so', 'yeah', 'yes', 'just', 'only', 'like',
    'about', 'of', 'in', 'on', 'it', 'its', "it's", 'that', 'this', 'total', 'said', 'says',
    'say', 'wait', 'actually', 'sorry', 'to', 'too', 'for', 'oh', 'o', 'more', 'minutes',
  ]);

  const ACCEPT = 0.72; // lowest similarity that still counts as that player
  const STRONG = 0.85; // at or above this the match is not flagged for a check

  function norm(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
  }

  function tokenize(text) {
    return String(text)
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u2212\u2013\u2014]/g, '-')
      .replace(/(\d),(?=\d)/g, '$1')
      .replace(/-\s+(?=\d)/g, '-')
      .match(/-?\d+|[a-z]+(?:'[a-z]+)?/g) || [];
  }

  function lev(a, b) {
    if (a === b) return 0;
    let prev = [];
    for (let j = 0; j <= b.length; j++) prev[j] = j;
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  // A rough "sounds the same" key: Lindsey, Lindsay and Lindsy all give "lnds".
  function phon(s) {
    s = s
      .replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
      .replace(/q/g, 'k').replace(/x/g, 'ks').replace(/z/g, 's').replace(/kn/g, 'n')
      .replace(/wr/g, 'r').replace(/gh/g, '').replace(/th/g, 't').replace(/dg/g, 'j');
    if (!s) return '';
    const first = /[aeiouy]/.test(s[0]) ? 'a' : s[0];
    return (first + s.slice(1).replace(/[aeiouyhw]/g, '')).replace(/(.)\1+/g, '$1');
  }

  function sim(a, b) {
    if (a === b) return 1;
    if (!a || !b) return 0;
    const closeness = 1 - lev(a, b) / Math.max(a.length, b.length);
    let s = closeness;
    const ka = phon(a), kb = phon(b);
    if (ka === kb && ka.length >= 2 && Math.abs(a.length - b.length) <= 2) {
      s = Math.max(s, 0.7 + 0.25 * closeness);
    }
    const short = a.length <= b.length ? a : b;
    const long = a.length <= b.length ? b : a;
    if (short.length >= 3 && long.startsWith(short)) s = Math.max(s, 0.86);
    return Math.min(s, 0.99);
  }

  function keysFor(p) {
    const keys = new Set();
    const full = norm(p.name);
    if (full) keys.add(full);
    String(p.name).split(/\s+/).map(norm).forEach((w) => { if (w.length >= 2) keys.add(w); });
    (p.aliases || []).forEach((a) => { const n = norm(a); if (n) keys.add(n); });
    return [...keys];
  }

  function buildRoster(players) {
    return players.map((p) => ({ p, keys: keysFor(p) }));
  }

  // Finds the player the words before a number most likely name. Looks at the
  // word nearest the number first.
  function matchName(words, roster) {
    const recent = words.slice(-4).map((w) => norm(w.replace(/'s$/, ''))).filter(Boolean);
    const none = { player: null, score: 0, heard: recent.length ? recent[recent.length - 1] : '' };
    if (!recent.length || !roster.length) return none;

    const cands = [];
    for (let k = recent.length - 1; k >= 0; k--) {
      cands.push(recent[k]);
      if (k > 0) cands.push(recent[k - 1] + recent[k]);
    }

    let weak = null;
    for (const text of cands) {
      let best = null, bestScore = 0, second = 0;
      for (const r of roster) {
        let s = 0;
        for (const key of r.keys) s = Math.max(s, sim(text, key));
        if (s > bestScore) { second = bestScore; bestScore = s; best = r.p; }
        else if (s > second) second = s;
      }
      if (bestScore < ACCEPT) continue;
      if (bestScore - second < 0.015) continue; // could be either of two players
      const hit = { player: best, score: bestScore, heard: text };
      if (bestScore >= STRONG) return hit;
      if (!weak) weak = hit;
    }
    return weak || none;
  }

  function readNumber(toks, i, allowSoundsLike) {
    let j = i, neg = false, signed = false;
    while (j < toks.length && (NEG.has(toks[j]) || POS.has(toks[j]))) {
      if (NEG.has(toks[j])) neg = true;
      signed = true;
      j++;
    }
    if (j >= toks.length) return null;
    const t = toks[j];
    let val;
    if (/^-?\d+$/.test(t)) {
      val = parseInt(t, 10);
      if (val < 0) { neg = true; val = -val; }
      j++;
    } else if (t in TENS) {
      val = TENS[t];
      j++;
      if (j < toks.length && toks[j] in ONES && ONES[toks[j]] >= 1 && ONES[toks[j]] <= 9) {
        val += ONES[toks[j]];
        j++;
      }
    } else if (t in ONES) {
      val = ONES[t];
      j++;
    } else if ((allowSoundsLike || signed) && t in SOUNDS_LIKE) {
      val = SOUNDS_LIKE[t];
      j++;
    } else {
      return null;
    }
    return { value: neg && val !== 0 ? -val : val, next: j };
  }

  /* parse(text, players) -> {
       entries: [{ player, score, heard, value, blitz }],  player is null when no name matched
       trailing: [words left over after the last score],
       leadingBlitz: true when the text opens with "blitz" (it belongs to the previous score)
     } */
  function parse(text, players) {
    const roster = buildRoster(players || []);
    const rosterWords = new Set();
    roster.forEach((r) => r.keys.forEach((k) => rosterWords.add(k)));

    const toks = tokenize(text);
    const entries = [];
    let words = [];
    let pendingBlitz = false;
    let leadingBlitz = false;
    let i = 0;

    while (i < toks.length) {
      const t = toks[i];

      if (BLITZ.has(t) && !rosterWords.has(t)) {
        if (words.length) pendingBlitz = true;
        else if (entries.length) entries[entries.length - 1].blitz = true;
        else leadingBlitz = true;
        i++;
        continue;
      }

      let num = rosterWords.has(t) ? null : readNumber(toks, i, false);
      if (!num && words.length && t in SOUNDS_LIKE && !rosterWords.has(t)) {
        const named = matchName(words, roster).player;
        if (named && !readNumber(toks, i + 1, false)) num = readNumber(toks, i, true);
      }

      if (num) {
        const m = matchName(words, roster);
        entries.push({ player: m.player, score: m.score, heard: m.heard, value: num.value, blitz: pendingBlitz });
        words = [];
        pendingBlitz = false;
        i = num.next;
        continue;
      }

      if (rosterWords.has(t) || !(FILLER.has(t) || NEG.has(t) || POS.has(t))) words.push(t);
      i++;
    }

    return { entries, trailing: words, leadingBlitz };
  }

  // A recogniser can offer several guesses for one phrase. Use the one that
  // names the most players on the roster.
  function pickBest(alternatives, players) {
    let best = null, bestRank = -1;
    for (const text of alternatives) {
      const res = parse(text, players);
      const rank = res.entries.reduce((n, e) => n + (e.player ? 2 + e.score : 0.1), 0);
      if (rank > bestRank) { best = res; bestRank = rank; }
    }
    return best || { entries: [], trailing: [], leadingBlitz: false };
  }

  const api = { parse, pickBest, norm, tokenize, sim, phon, STRONG, ACCEPT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BlitzParse = api;
})(typeof self !== 'undefined' ? self : this);
