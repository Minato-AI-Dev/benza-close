/* =========================================================
   便座クローズ！ — 便器の気分になれるタイミングゲーム
   =========================================================
   座標系: SVG viewBox 0 0 800 480
   state.y = お尻の底の y。便座の上面 SEAT_Y に届く前に蓋を閉められれば勝ち。
   ========================================================= */
(() => {
  'use strict';

  /* ---------- 定数 ---------- */
  const SEAT_Y = 310;         // 便座の上面（ここに届いたら「座られた」）
  const START_Y = 97;         // 立っているときのお尻の底
  const IDLE_Y = 235;         // タイトル画面での中腰
  const AWAY_X = -470;        // 画面の左外（ここから後ずさりで入ってくる）
  const ZONE_GOOD_TOP = 200;  // グッド判定帯の上端（お尻の底）
  const ZONE_JUST_TOP = 270;  // ジャスト判定帯の上端（お尻の底）
  const ZONE_GOD_TOP = 296;   // 神業判定帯の上端（お尻の底）
  const LID_Y = 302;          // 閉じた蓋の上面（お尻がバウンドする高さ）
  const MAX_LIVES = 3;
  const LIFE_UP_COMBO = 10;   // このコンボ数ごとにライフが1つ回復
  const MAX_SPEED = 600;      // 落下速度の上限（px/秒）
  const RANKING_SIZE = 5;
  const BEST_KEY = 'benzaClose.bestScore';
  const RANKING_KEY = 'benzaClose.ranking';
  const MUTE_KEY = 'benzaClose.muted';

  /* ---------- おじさんの種類 ----------
     from   : 初登場ラウンド（そのラウンドでは必ず出る）
     shirt / shorts : 服の色
     speed  : 基本速度への倍率
     bonus  : 得点の倍率
     step   : 1フレームぶんの速度倍率を返す（省略時は等速）。
              r はそのラウンド専用の作業領域、bottom はお尻の底の y          */
  const OJISAN = [
    { id: 'normal', name: 'ふつうのおじさん', color: '#1f7a56', shirt: '#a0eac0', shorts: '#9fa3e0', from: 1, speed: 1, bonus: 1 },
    { id: 'hasty', name: 'せっかちおじさん', color: '#b23a26', shirt: '#eaa59b', shorts: '#9fd6e6', from: 3, speed: 1.35, bonus: 1.2 },
    { id: 'slow', name: 'のんびりおじさん', color: '#80600a', shirt: '#ecd79a', shorts: '#a3e6b5', from: 4, speed: 0.62, bonus: 1 },
    {
      id: 'feint', name: 'フェイントおじさん', color: '#7c3aa0', shirt: '#d39aee', shorts: '#e59bc2', from: 6, speed: 1.1, bonus: 1.5,
      // ゾーンの手前でピタッと止まり、忘れたころに落ちてくる
      step(r, bottom, dt) {
        if (r.stopAt === undefined) {
          r.stopAt = 135 + Math.random() * 50;
          r.wait = 0.35 + Math.random() * 0.6;
        }
        if (bottom >= r.stopAt && r.wait > 0) { r.wait -= dt; return 0; }
        return 1;
      },
    },
    {
      id: 'wiggle', name: 'もじもじおじさん', color: '#20668f', shirt: '#a0d3f0', shorts: '#e3a2ea', from: 8, speed: 0.95, bonus: 1.3,
      // 左右に揺れながら、速くなったり遅くなったりする
      step(r) {
        r.x = Math.sin(r.t * 7) * 15;
        return 1 + 0.65 * Math.sin(r.t * 5);
      },
    },
    {
      id: 'dive', name: '急降下おじさん', color: '#3f46a8', shirt: '#a0aaeb', shorts: '#b1df9b', from: 10, speed: 0.6, bonus: 1.5,
      // ゆっくり来たと思ったら、途中から一気に加速する
      step(r, bottom) { return bottom < 130 ? 1 : Math.min(2.6, 1 + (bottom - 130) / 40); },
    },
  ];

  const RANKS = [
    [8000, '伝説の便器'],
    [4000, '鉄壁の便器'],
    [2000, 'ベテラン便器'],
    [800, '一人前の便器'],
    [0, '見習い便器'],
  ];

  /* ---------- DOM ---------- */
  const $ = (id) => document.getElementById(id);
  const stageWrap = $('stageWrap');
  const ojisanEl = $('ojisan');
  const lid = $('lid');
  const zone = $('zone');
  const voice = $('voice');
  const judge = $('judge');
  const judgeMain = $('judgeMain');
  const judgeSub = $('judgeSub');
  const scoreEl = $('score');
  const roundEl = $('round');
  const comboEl = $('combo');
  const livesEl = $('lives');
  const closeBtn = $('closeBtn');
  const titleScreen = $('titleScreen');
  const pauseScreen = $('pauseScreen');
  const overScreen = $('overScreen');
  const startBtn = $('startBtn');
  const resumeBtn = $('resumeBtn');
  const quitBtn = $('quitBtn');
  const retryBtn = $('retryBtn');
  const shareBtn = $('shareBtn');
  const pauseBtn = $('pauseBtn');
  const stage = $('stage');
  const marker = $('marker');
  const zoneLabel = $('zoneLabel');
  const nametag = $('nametag');
  const fx = $('fx');
  const muteBtn = $('muteBtn');
  const muteIcon = $('muteIcon');

  /* ---------- 状態 ---------- */
  const state = {
    phase: 'title',   // title | enter | fall | resolve | over
    y: IDLE_Y,
    speed: 0,
    score: 0,
    round: 1,
    combo: 0,
    best: 0,
    lives: MAX_LIVES,
    x: 0,              // 腰の左右の揺れ
    offX: AWAY_X,      // おじさん全体の横位置（0 が便器の前）
    maxCombo: 0,
    justCount: 0,
    ojisan: OJISAN[0],
    run: {},           // おじさんの動きの作業領域（ラウンドごとに初期化）
    tween: null,
    timers: [],        // 一時停止に対応した遅延実行
    paused: false,
    zoneCuePlayed: false,
    muted: false,
  };

  /* ---------- 保存（localStorageは失敗しても無視） ---------- */
  function load(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* 保存不可の環境では記録しない */ }
  }

  function loadRanking() {
    let list = [];
    try { list = JSON.parse(load(RANKING_KEY)) || []; } catch (e) { /* 壊れていたら空から */ }
    if (!Array.isArray(list)) list = [];
    list = list.filter((r) => r && Number.isFinite(r.score) && r.score > 0);
    // 旧バージョンのベストスコアを引き継ぐ
    const old = Number(load(BEST_KEY));
    if (!list.length && old > 0) list.push({ score: old, round: 0 });
    return list.sort((a, b) => b.score - a.score).slice(0, RANKING_SIZE);
  }

  state.muted = load(MUTE_KEY) === '1';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* =========================================================
     サウンド（WebAudioで軽く合成）
     ========================================================= */
  let audioCtx = null;
  let masterGain = null;

  function ensureAudio() {
    if (audioCtx) return audioCtx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = state.muted ? 0 : 0.45;
      masterGain.connect(audioCtx.destination);
    } catch (e) {
      audioCtx = null;
    }
    return audioCtx;
  }

  function unlockAudio() {
    ensureAudio();
    if (audioCtx && audioCtx.state !== 'running') audioCtx.resume();
  }

  function vibrate(pattern) {
    if (navigator.vibrate && !state.muted) navigator.vibrate(pattern);
  }

  function tone({ freq, freqEnd, type = 'sine', start = 0, dur = 0.15, gain = 0.3 }) {
    if (!audioCtx || state.muted) return;
    const t0 = audioCtx.currentTime + start;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  const sfx = {
    clack() {
      tone({ freq: 260, freqEnd: 70, type: 'square', dur: 0.14, gain: 0.22 });
      tone({ freq: 900, freqEnd: 320, type: 'triangle', dur: 0.09, gain: 0.16 });
    },
    boing() {
      tone({ freq: 300, freqEnd: 640, type: 'sine', dur: 0.1, gain: 0.3 });
      tone({ freq: 640, freqEnd: 240, type: 'sine', start: 0.1, dur: 0.22, gain: 0.26 });
    },
    thud() {
      tone({ freq: 110, freqEnd: 38, type: 'sine', dur: 0.34, gain: 0.45 });
      tone({ freq: 200, freqEnd: 60, type: 'triangle', dur: 0.16, gain: 0.2 });
    },
    good() {
      tone({ freq: 660, type: 'sine', dur: 0.12, gain: 0.24 });
      tone({ freq: 880, type: 'sine', start: 0.09, dur: 0.16, gain: 0.24 });
    },
    just() {
      tone({ freq: 784, type: 'sine', dur: 0.1, gain: 0.24 });
      tone({ freq: 1046, type: 'sine', start: 0.08, dur: 0.1, gain: 0.24 });
      tone({ freq: 1318, type: 'sine', start: 0.16, dur: 0.22, gain: 0.24 });
    },
    god() {
      sfx.just();
      tone({ freq: 1568, type: 'sine', start: 0.26, dur: 0.14, gain: 0.22 });
      tone({ freq: 2093, type: 'sine', start: 0.36, dur: 0.34, gain: 0.22 });
    },
    lifeUp() {
      [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, type: 'triangle', start: 0.3 + i * 0.09, dur: 0.16, gain: 0.26 }));
    },
    over() {
      tone({ freq: 520, type: 'triangle', dur: 0.18, gain: 0.24 });
      tone({ freq: 418, type: 'triangle', start: 0.16, dur: 0.2, gain: 0.24 });
      tone({ freq: 330, type: 'triangle', start: 0.34, dur: 0.24, gain: 0.24 });
      tone({ freq: 220, freqEnd: 110, type: 'sine', start: 0.56, dur: 0.5, gain: 0.28 });
    },
  };

  /* =========================================================
     UI更新
     ========================================================= */
  function setVoice(text) {
    voice.textContent = text;
  }

  function renderLives() {
    livesEl.innerHTML = '';
    for (let i = 0; i < MAX_LIVES; i++) {
      const span = document.createElement('span');
      span.className = 'life' + (i >= state.lives ? ' is-lost' : '');
      livesEl.appendChild(span);
    }
  }

  function renderHud() {
    scoreEl.textContent = String(state.score);
    roundEl.textContent = String(state.round);
    comboEl.textContent = String(state.combo);
    renderLives();
  }

  function showJudge(main, sub, type) {
    judgeMain.textContent = main;
    judgeSub.textContent = sub;
    judge.dataset.type = type;
    judge.classList.remove('show');
    // リフローを挟んでアニメーションを再生し直す
    void judge.offsetWidth;
    judge.classList.add('show');
  }

  /* ---------- おじさんの姿勢 ----------
     足首を床に固定し、お尻の高さからひざの位置を逆算する（2関節IK）。
     お尻は下がるほど後ろ（右）へ引け、上体は中腰でいちばん前に傾く。 */
  const ANKLE = { x: 214, y: 392 };
  const SHIN = 110;
  const THIGH = 196;
  const HIP_TO_BOTTOM = 36;                 // 腰の関節からお尻の底まで
  const TORSO_PIVOT = { x: 446, y: 275 };   // 上半身の絵の、腰の位置
  const SHOULDER = { x: 446, y: 192 };      // 上半身の絵の、肩の位置
  const parts = {};
  ojisanEl.querySelectorAll('[data-part]').forEach((el) => {
    (parts[el.dataset.part] = parts[el.dataset.part] || []).push(el);
  });
  const torso = $('torso');

  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  const pt = (p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  const setLine = (name, d) => parts[name].forEach((el) => el.setAttribute('d', d));
  const setCenter = (name, p) => parts[name].forEach((el) => {
    el.setAttribute('cx', p.x.toFixed(1));
    el.setAttribute('cy', p.y.toFixed(1));
  });

  function renderPose() {
    const k = Math.max(0, Math.min(1, (state.y - START_Y) / (SEAT_Y - START_Y))); // 0=直立 1=着座
    const hip = {
      x: 236 + 174 * Math.sin(k * Math.PI / 2) + state.x,
      y: state.y - HIP_TO_BOTTOM,
    };

    // ひざ: 足首と腰の距離から求める。直立で届かないぶんは脚をわずかに伸ばす
    const dx = hip.x - ANKLE.x;
    const dy = hip.y - ANKLE.y;
    const d = Math.hypot(dx, dy);
    const stretch = Math.max(1, d / (SHIN + THIGH - 2));
    const a = SHIN * stretch;
    const b = THIGH * stretch;
    const along = (a * a - b * b + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    const knee = {
      x: ANKLE.x + (dx * along + dy * out) / d,
      y: ANKLE.y + (dy * along - dx * out) / d,
    };

    const lean = (4 + 26 * Math.sin(k * Math.PI)) * Math.PI / 180;
    const cos = Math.cos(lean);
    const sin = Math.sin(lean);
    const sx = SHOULDER.x - TORSO_PIVOT.x;
    const sy = SHOULDER.y - TORSO_PIVOT.y;
    const shoulder = { x: hip.x + sx * cos + sy * sin, y: hip.y - sx * sin + sy * cos };
    const thighPoint = lerp(hip, knee, 0.3 + 0.32 * k);
    const hand = { x: thighPoint.x + 8 * (1 - k), y: thighPoint.y - 34 * k };
    const elbow = lerp(shoulder, hand, 0.5);
    elbow.x += 26;
    elbow.y += 20 * k;
    const s1 = lerp(shoulder, elbow, 0.55);
    const s2 = lerp(s1, lerp(elbow, hand, 0.55), 0.55);
    const s2in = lerp(s1, s2, 0.86);
    const top = { x: shoulder.x + 1, y: shoulder.y - 17 };

    setLine('thigh', `M ${pt(hip)} L ${pt(knee)}`);
    setLine('shin', `M ${pt(knee)} L ${pt(ANKLE)}`);
    setLine('shorts', `M ${pt(hip)} L ${pt(lerp(hip, knee, 0.5))}`);
    setLine('shortsFill', `M ${pt(hip)} L ${pt(lerp(hip, knee, 0.48))}`);
    setCenter('butt', { x: hip.x + 10 * k + 6, y: hip.y - 3 });
    setLine('arm', `M ${pt(shoulder)} Q ${pt(elbow)} ${pt(hand)}`);
    setCenter('hand', hand);
    setLine('sleeve', `M ${pt(top)} Q ${pt(s1)} ${pt(s2)}`);
    setLine('sleeveFill', `M ${pt({ x: top.x, y: top.y - 3 })} Q ${pt(s1)} ${pt(s2in)}`);
    torso.setAttribute('transform',
      `translate(${pt({ x: hip.x - TORSO_PIVOT.x, y: hip.y - TORSO_PIVOT.y })}) rotate(${(-lean * 180 / Math.PI).toFixed(2)} ${TORSO_PIVOT.x} ${TORSO_PIVOT.y})`);

    // 出入りするときは、ぴょこぴょこ歩く
    const hop = -Math.abs(Math.sin(state.offX / 38)) * 12;
    ojisanEl.setAttribute('transform', `translate(${state.offX.toFixed(1)} ${hop.toFixed(1)})`);
    marker.setAttribute('transform', `translate(0 ${state.y.toFixed(1)})`);
  }

  function setFace(name) { ojisanEl.dataset.face = name; }

  function setZone(on) {
    zone.style.opacity = on ? '1' : '0';
    zoneLabel.style.opacity = on ? '1' : '0';
    marker.classList.toggle('is-off', !on);
  }

  /* ---------- 紙ふぶき ---------- */
  const FX_COLORS = ['#ffb130', '#e4573d', '#2fae7d', '#6f86e0', '#f28ab2'];

  function burst(count) {
    if (reducedMotion.matches || !fx.animate) return;
    for (let i = 0; i < count; i++) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      c.setAttribute('width', '10');
      c.setAttribute('height', '7');
      c.setAttribute('rx', '2');
      c.setAttribute('fill', FX_COLORS[i % FX_COLORS.length]);
      fx.appendChild(c);
      const angle = Math.PI * (1.08 + 0.84 * Math.random());
      const dist = 90 + Math.random() * 170;
      const x = 390 + (Math.random() - 0.5) * 200;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist;
      const spin = (Math.random() - 0.5) * 720;
      c.animate([
        { transform: `translate(${x}px, ${LID_Y}px) rotate(0deg)`, opacity: 1, easing: 'ease-out' },
        { transform: `translate(${x + dx}px, ${LID_Y + dy}px) rotate(${spin}deg)`, opacity: 1, offset: 0.45, easing: 'ease-in' },
        { transform: `translate(${x + dx * 1.3}px, ${LID_Y + 130}px) rotate(${spin * 1.6}deg)`, opacity: 0 },
      ], { duration: 750 + Math.random() * 350 }).onfinish = () => c.remove();
    }
  }

  /* =========================================================
     トゥイーンと遅延実行（どちらも一時停止中は進まない）
     ========================================================= */
  function after(sec, fn) {
    state.timers.push({ left: sec, fn });
  }

  function stepTimers(dt) {
    const due = [];
    state.timers = state.timers.filter((t) => {
      t.left -= dt;
      if (t.left > 0) return true;
      due.push(t);
      return false;
    });
    due.forEach((t) => t.fn());
  }

  const easeOut = (k) => 1 - Math.pow(1 - k, 3);
  const easeIn = (k) => k * k * k;


  function startTween(key, to, dur, ease, onDone) {
    state.tween = { key, from: state[key], to, t: 0, dur, ease: ease || easeOut, onDone };
  }

  function stepTween(dt) {
    const tw = state.tween;
    tw.t += dt;
    const k = Math.min(1, tw.t / tw.dur);
    state[tw.key] = tw.from + (tw.to - tw.from) * tw.ease(k);
    renderPose();
    if (k >= 1) {
      state.tween = null;
      if (tw.onDone) tw.onDone();
    }
  }

  // 立ち上がって、左へ退場する
  function leave(standDur, onDone) {
    startTween('y', START_Y, standDur, easeOut, () => {
      startTween('offX', AWAY_X, 0.34, easeIn, onDone);
    });
  }

  /* =========================================================
     ラウンド進行
     ========================================================= */
  const VOICE_START = [
    '……来る。',
    '落ち着け、便器。',
    'まだか…？',
    'お尻の気配がする…',
    '今度こそ、きれいに閉める。',
    '便器の意地、見せてやる。',
  ];

  function speedForRound(round) {
    return Math.min(180 + (round - 1) * 20, 480); // px/秒
  }

  function pickOjisan(round) {
    const debut = OJISAN.find((o) => o.from === round);
    if (debut) return debut;
    const pool = OJISAN.filter((o) => o.from <= round);
    // 同じおじさんが続きにくいように、直前と同じなら引き直す
    const pick = () => pool[Math.floor(Math.random() * pool.length)];
    const first = pick();
    return first === state.ojisan ? pick() : first;
  }

  function showNametag(o) {
    nametag.textContent = o.bonus > 1 ? `${o.name}　得点×${o.bonus}` : o.name;
    nametag.style.setProperty('--tag', o.color);
    nametag.hidden = false;
    nametag.classList.remove('is-new');
    void nametag.offsetWidth;
    nametag.classList.add('is-new');
  }

  // 立った姿勢から、お尻を下ろし始める（入場後と、一時停止からの再開時）
  function lowerButt() {
    state.phase = 'fall';
    state.y = START_Y;
    state.x = 0;
    state.offX = 0;
    state.run = { t: 0 };
    state.lead = 0.15 + Math.random() * 0.45; // 下ろし始めるまでの間
    state.zoneCuePlayed = false;
    state.tween = null;
    closeBtn.disabled = false;
    setZone(true);
    renderPose();
  }

  function dressOjisan() {
    stage.style.setProperty('--shirt', state.ojisan.shirt);
    stage.style.setProperty('--shorts', state.ojisan.shorts);
  }

  function startRound() {
    state.phase = 'enter';
    state.ojisan = pickOjisan(state.round);
    state.speed = speedForRound(state.round) * state.ojisan.speed;
    dressOjisan();
    showNametag(state.ojisan);
    setFace('work');
    lid.classList.remove('closed');
    closeBtn.disabled = true;
    state.y = START_Y;
    state.x = 0;
    state.offX = AWAY_X;
    renderHud();
    setVoice(VOICE_START[Math.floor(Math.random() * VOICE_START.length)]);
    startTween('offX', 0, 0.42, easeOut, lowerButt);
  }

  function nextRound() {
    state.round += 1;
    startRound();
  }

  // 判定が出たあと、操作を受け付けない状態にする
  function lockInput() {
    state.phase = 'resolve';
    closeBtn.disabled = true;
    setZone(false);
  }

  function flashWrap(cls) {
    stageWrap.classList.remove('is-shaking', 'is-happy');
    void stageWrap.offsetWidth;
    stageWrap.classList.add(cls);
    window.setTimeout(() => stageWrap.classList.remove(cls), 520);
  }

  /* ---------- 判定 ---------- */
  const JUDGES = [
    { type: 'just', from: ZONE_GOD_TOP, main: '神業！！', base: 300, step: 30, sound: 'god', confetti: 34, voices: ['紙一重…いや、神一重。', '便器、極まる。'] },
    { type: 'just', from: ZONE_JUST_TOP, main: 'ジャスト！', base: 200, step: 20, sound: 'just', confetti: 16, voices: ['完璧な一撃。', 'いい音だ…！', 'その調子、便器。'] },
    { type: 'good', from: ZONE_GOOD_TOP, main: 'グッド！', base: 100, step: 10, sound: 'good', confetti: 0, voices: ['ふぅ…セーフ。', 'もう少し引きつけられる。', '閉まった…！'] },
  ];

  function tryClose() {
    if (state.phase !== 'fall' || state.paused) return;
    unlockAudio();

    const bottom = state.y;
    const result = JUDGES.find((j) => bottom >= j.from);
    lockInput();
    sfx.clack();
    lid.classList.add('closed');

    if (result) closeSuccess(result);
    else closeTooEarly();
  }

  function closeTooEarly() {
    loseLife();
    vibrate(60);
    setVoice('あっ、早すぎた…開け直される。');
    showJudge('早すぎ！', '便座を開け直された　ライフ −1', 'miss');
    after(0.45, () => {
      lid.classList.remove('closed');
      leave(0.3, state.lives > 0 ? nextRound : gameOver);
    });
  }

  function closeSuccess(j) {
    state.combo += 1;
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    if (j.type === 'just') state.justCount += 1;
    const gain = Math.round((j.base + state.combo * j.step) * state.ojisan.bonus);
    state.score += gain;

    const lifeUp = state.combo % LIFE_UP_COMBO === 0 && state.lives < MAX_LIVES;
    if (lifeUp) state.lives += 1;

    vibrate(j.type === 'just' ? [20, 30, 30] : 20);
    const combo = state.combo > 1 ? `　${state.combo}コンボ` : '';
    showJudge(j.main, lifeUp ? `＋${gain}　ライフ回復！` : `＋${gain}${combo}`, j.type);
    setVoice(lifeUp ? '力がみなぎってきた…！' : j.voices[Math.floor(Math.random() * j.voices.length)]);
    renderHud();

    // 閉じた蓋にお尻をぶつけて、びっくりして飛び上がる
    setFace('shock');
    startTween('y', LID_Y, 0.09, easeIn, () => {
      sfx.boing();
      sfx[j.sound]();
      if (lifeUp) sfx.lifeUp();
      flashWrap('is-happy');
      burst(j.confetti);
      after(0.12, () => leave(0.34, nextRound));
    });
  }

  /* ---------- ライフ減少・座られる ---------- */
  function loseLife() {
    state.lives = Math.max(0, state.lives - 1);
    state.combo = 0;
    renderHud();
  }

  function setSeated(on) {
    stageWrap.classList.toggle('is-seated', on);
    setFace(on ? 'rest' : 'work');
  }

  function settleSit() {
    // お尻が便座に着地 → ほっとひと息つく
    lockInput();
    loseLife();
    vibrate(180);
    sfx.thud();
    setSeated(true);
    flashWrap('is-shaking');
    setVoice('うわっ……座られた。');
    showJudge('座られた…', 'ライフ −1', 'miss');

    after(1.4, () => {
      if (state.lives <= 0) {
        gameOver();
        return;
      }
      setSeated(false);
      leave(0.4, nextRound);
    });
  }

  /* =========================================================
     ループ
     ========================================================= */
  let lastTs = 0;

  function frame(ts) {
    const dt = Math.min((ts - lastTs) / 1000, 0.05);
    lastTs = ts;
    requestAnimationFrame(frame);
    if (state.paused) return;

    stepTimers(dt);
    if (state.tween) {
      stepTween(dt);
    } else if (state.phase === 'fall') {
      if (state.lead > 0) {
        state.lead -= dt;
        return;
      }
      const o = state.ojisan;
      state.run.t += dt;
      const rate = o.step ? o.step(state.run, state.y, dt) : 1;
      state.y = Math.min(SEAT_Y, state.y + Math.min(state.speed * rate, MAX_SPEED) * dt);
      state.x = state.run.x || 0;
      renderPose();

      const bottom = state.y;
      if (bottom >= SEAT_Y) {
        state.x = 0;
        renderPose();
        settleSit();
      } else if (!state.zoneCuePlayed && bottom >= ZONE_JUST_TOP) {
        state.zoneCuePlayed = true;
        setVoice('ここだ！！');
      }
    }
  }

  /* =========================================================
     画面の切り替え（すべてネイティブの <dialog>）
     ========================================================= */
  let openedAt = 0;

  function openDialog(d) {
    [titleScreen, pauseScreen, overScreen].forEach((x) => { if (x !== d && x.open) x.close(); });
    if (!d.open) d.showModal();
    d.scrollTop = 0;
    openedAt = performance.now();
  }

  // 連打の勢いで、開いた直後のボタンを押してしまうのを防ぐ
  const guarded = (fn) => () => { if (performance.now() - openedAt > 450) fn(); };

  function resetRun() {
    state.score = 0;
    state.round = 1;
    state.combo = 0;
    state.maxCombo = 0;
    state.justCount = 0;
    state.lives = MAX_LIVES;
    state.ojisan = OJISAN[0];
    state.tween = null;
    state.timers = [];
    state.paused = false;
    setSeated(false);
    judge.classList.remove('show');
  }

  function showTitle() {
    resetRun();
    state.phase = 'title';
    state.y = IDLE_Y;
    state.x = 0;
    state.offX = 0;
    lid.classList.remove('closed');
    setZone(false);
    dressOjisan();
    nametag.hidden = true;
    pauseBtn.hidden = true;
    closeBtn.disabled = true;
    setVoice('……。');
    renderPose();
    renderHud();

    const best = loadRanking()[0];
    $('titleBest').hidden = !best;
    if (best) $('titleBest').textContent = `ベストスコア ${best.score}`;
    openDialog(titleScreen);
  }

  function startGame() {
    unlockAudio();
    resetRun();
    state.phase = 'enter';
    titleScreen.close();
    overScreen.close();
    pauseBtn.hidden = false;
    startRound();
  }

  function pauseGame() {
    if (state.paused || !['enter', 'fall', 'resolve'].includes(state.phase)) return;
    state.paused = true;
    openDialog(pauseScreen);
  }

  function resumeGame() {
    if (!state.paused) return;
    state.paused = false;
    pauseScreen.close();
    if (state.phase === 'fall') lowerButt();
  }

  function gameOver() {
    state.phase = 'over';
    pauseBtn.hidden = true;
    nametag.hidden = true;
    sfx.over();

    const entry = { score: state.score, round: state.round };
    const list = loadRanking();
    if (entry.score > 0) list.push(entry);
    list.sort((a, b) => b.score - a.score);
    const ranking = list.slice(0, RANKING_SIZE);
    save(RANKING_KEY, JSON.stringify(ranking));
    if (ranking.length) save(BEST_KEY, String(ranking[0].score));

    $('finalScore').textContent = String(state.score);
    $('finalCombo').textContent = String(state.maxCombo);
    $('finalJust').textContent = `${state.justCount}回`;
    $('rankName').textContent = RANKS.find(([min]) => state.score >= min)[1];
    renderRanking(ranking, entry);

    const lines = [
      '何度も座られてしまった。便器は少しへこんでいる。',
      'おじさんは満足そうだ。次こそ、きれいに閉めたい。',
      '便座は開いたままだ。リベンジの時が来た。',
    ];
    $('overMsg').textContent = ranking[0] === entry
      ? '自己ベスト更新！ それでも最後は座られる運命。'
      : lines[Math.floor(Math.random() * lines.length)];
    shareBtn.textContent = '結果をシェア';
    openDialog(overScreen);
  }

  function renderRanking(ranking, current) {
    const el = $('ranking');
    el.replaceChildren(...ranking.map((r, i) => {
      const li = document.createElement('li');
      if (r === current) {
        li.className = 'is-current';
        li.setAttribute('aria-current', 'true');
      }
      [`${i + 1}位`, String(r.score), r.round ? `ラウンド${r.round}` : ''].forEach((t) => {
        const span = document.createElement('span');
        span.textContent = t;
        li.appendChild(span);
      });
      return li;
    }));
    if (!ranking.length) el.textContent = 'まだ記録がありません';
  }

  async function shareResult() {
    // 埋め込み表示では枠の内部URLになってしまうので、直接開かれているときだけURLを添える
    const url = window.top === window && location.protocol.startsWith('http') ? location.href : '';
    const text = `「便座クローズ！」で${state.score}点（ラウンド${state.round}）。称号は「${$('rankName').textContent}」でした。`;
    if (navigator.share) {
      try {
        await navigator.share(url ? { text, url } : { text });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return; // 自分でキャンセルした
      }
    }
    // 共有機能が使えない環境ではコピーする
    try {
      await navigator.clipboard.writeText(url ? `${text}\n${url}` : text);
      shareBtn.textContent = 'コピーしました';
    } catch (e) {
      shareBtn.textContent = 'コピーできませんでした';
    }
  }

  /* =========================================================
     入力
     ========================================================= */
  // click は指を離した瞬間に発火して判定が遅れるので、押した瞬間の pointerdown で閉める
  closeBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    tryClose();
  });
  // スクリーンリーダーなど、ポインターを使わない操作
  closeBtn.addEventListener('click', (e) => { if (e.detail === 0) tryClose(); });

  // ステージのタップでも閉められる（ボタン類は除く）
  stageWrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    if (state.phase !== 'fall') return;
    e.preventDefault();
    tryClose();
  });

  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return; // ダイアログ中の操作はブラウザに任せる
    if (e.key === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      pauseGame();
      return;
    }
    if (e.code === 'KeyM' && !e.repeat) {
      muteBtn.click();
      return;
    }
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowUp' || e.code === 'KeyZ') {
      e.preventDefault();
      if (!e.repeat) tryClose();
    }
  });

  startBtn.addEventListener('click', startGame);
  retryBtn.addEventListener('click', guarded(startGame));
  shareBtn.addEventListener('click', guarded(shareResult));
  resumeBtn.addEventListener('click', resumeGame);
  quitBtn.addEventListener('click', showTitle);
  pauseBtn.addEventListener('click', pauseGame);

  // Esc や「戻る」操作でダイアログが閉じられたとき
  titleScreen.addEventListener('close', () => { if (state.phase === 'title' && !titleScreen.open) openDialog(titleScreen); });
  pauseScreen.addEventListener('close', () => { if (!pauseScreen.open) resumeGame(); });
  overScreen.addEventListener('close', () => { if (state.phase === 'over' && !overScreen.open) showTitle(); });

  // サウンド切替
  function renderMute() {
    muteBtn.setAttribute('aria-pressed', String(state.muted));
    muteIcon.textContent = state.muted ? '🔇' : '🔊';
    if (masterGain) masterGain.gain.value = state.muted ? 0 : 0.45;
  }

  muteBtn.addEventListener('click', () => {
    state.muted = !state.muted;
    save(MUTE_KEY, state.muted ? '1' : '0');
    renderMute();
  });

  // タブを離れたら一時停止
  document.addEventListener('visibilitychange', () => {
    lastTs = performance.now();
    if (document.hidden) pauseGame();
  });

  // 狭い画面では左右を切り詰めて、便器とお尻を大きく映す
  const narrow = window.matchMedia('(max-width: 520px)');
  function fitStage() {
    stage.setAttribute('viewBox', narrow.matches ? '145 0 540 480' : '0 0 800 480');
  }
  narrow.addEventListener('change', fitStage);

  /* ---------- 初期化 ---------- */
  fitStage();
  renderMute();
  showTitle();
  requestAnimationFrame((ts) => {
    lastTs = ts;
    requestAnimationFrame(frame);
  });
})();
