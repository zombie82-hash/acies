/* =========================================================================
   Stratego FIELD PROTOCOL — 순수 규칙 엔진
   의존성 없음 · DOM 접근 없음 · window.SG.Rules 로 노출.
   모든 상태는 JSON 직렬화 가능한 평범한 객체이며, 엔진 함수는 전달받은
   상태를 직접 변경하고 결과 설명 객체를 반환한다.
   정보 은닉은 엔진 책임이다: 로그는 구조화된 형태로만 저장하고
   logText(entry, viewer)가 뷰어별로 리댁션한다.
   ========================================================================= */
(function (global) {
  'use strict';

  const SG = global.SG || (global.SG = {});

  const N = 10;
  const FILES = 'ABCDEFGHIJ';
  /* 호수 8칸: 3~6행의 가운데 2×2 블록 두 개 */
  const LAKES = new Set([42, 43, 46, 47, 52, 53, 56, 57]);
  /* 동일 두 칸 통과 허용 횟수 (6 = 왕복 3회). 7번째는 금지 */
  const SWING_LIMIT = 6;
  /* 무교전 한계: 이 수만큼 교전 없이 진행되면 무승부 */
  const DRAW_PLIES = 300;
  const VERSION = 2;

  const ROSTER = [
    { kind: 'rank', rank: 10, name: '원수',   count: 1 },
    { kind: 'rank', rank: 9,  name: '대장',   count: 1 },
    { kind: 'rank', rank: 8,  name: '대령',   count: 2 },
    { kind: 'rank', rank: 7,  name: '소령',   count: 3 },
    { kind: 'rank', rank: 6,  name: '대위',   count: 4 },
    { kind: 'rank', rank: 5,  name: '중위',   count: 4 },
    { kind: 'rank', rank: 4,  name: '하사',   count: 4 },
    { kind: 'rank', rank: 3,  name: '공병',   count: 5 },
    { kind: 'rank', rank: 2,  name: '정찰병', count: 8 },
    { kind: 'rank', rank: 1,  name: '첩보',   count: 1 },
    { kind: 'bomb', rank: null, name: '폭탄', count: 6 },
    { kind: 'flag', rank: null, name: '깃발', count: 1 }
  ];

  const SIDE = {
    A: { code: 'A', name: 'ATLAS',  role: '하단' },
    B: { code: 'B', name: 'BOREAL', role: '상단' }
  };

  /* ── 좌표계 ─────────────────────────────────────────────────────────── */
  const rowOf = i => Math.floor(i / N);
  const colOf = i => i % N;
  const other = s => (s === 'A' ? 'B' : 'A');
  const sq = i => FILES[colOf(i)] + String(N - rowOf(i));
  const pairKey = (a, b) => (a < b ? a + ':' + b : b + ':' + a);
  const tag = (kind, rank) => (kind === 'rank' ? 'r' + rank : kind);

  function rankName(rank) {
    const r = ROSTER.find(x => x.kind === 'rank' && x.rank === rank);
    return r ? r.name : '—';
  }

  /* A는 6~9행(하단), B는 0~3행(상단)에서 출발한다 */
  function homeRows(owner) { return owner === 'A' ? [6, 7, 8, 9] : [0, 1, 2, 3]; }
  function backRows(owner) { return owner === 'A' ? [8, 9] : [0, 1]; }
  function forwardDir(owner) { return owner === 'A' ? -1 : 1; }

  function cellsOfRows(rows) {
    const out = [];
    for (const r of rows) for (let c = 0; c < N; c++) out.push(r * N + c);
    return out;
  }

  /* ── 난수 ───────────────────────────────────────────────────────────── */
  function rngFrom(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rng) {
    const r = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  const pick = (arr, rng) => arr[Math.floor((rng || Math.random)() * arr.length)];

  /* 편성표 총계 — 진영당 40기 */
  const TOTAL_PIECES = ROSTER.reduce((s, r) => s + r.count, 0);

  /* ── 기물 ───────────────────────────────────────────────────────────── */
  function makePieces(owner) {
    const out = [];
    let n = 0;
    for (const r of ROSTER) {
      for (let k = 0; k < r.count; k++) {
        out.push({
          id: owner + '-' + (n++),
          owner: owner,
          kind: r.kind,
          rank: r.rank,
          name: r.name,
          known: false,   // 전투로 정체가 공개되었는가
          swing: null     // { key, n } 동일 구간 통과 추적
        });
      }
    }
    return out;
  }

  function pieceLabel(p) {
    if (!p) return '—';
    if (p.kind === 'bomb') return '폭탄';
    if (p.kind === 'flag') return '깃발';
    return p.name;
  }

  function pieceGlyph(p) {
    if (!p) return '';
    if (p.kind === 'bomb') return '◆';
    if (p.kind === 'flag') return '⚑';
    return String(p.rank);
  }

  function emptyBoard() { return new Array(N * N).fill(null); }

  /* ── 배치 ───────────────────────────────────────────────────────────── */
  /* backLimit = true  : 폭탄·깃발은 후방 2열에만 배치 (참조 구현 기본값)
     backLimit = false : 진영 4열 어디든 배치 (선택 가능한 변형 규칙)       */
  function deployment(owner, rng, backLimit) {
    const limit = backLimit !== false;
    const pieces = makePieces(owner);

    /* 제한 없음 — 40칸 전체에 무작위 배치 */
    if (!limit) {
      const allCells = shuffle(cellsOfRows(homeRows(owner)), rng);
      const allPieces = shuffle(pieces.slice(), rng);
      return allPieces.map((p, i) => ({ idx: allCells[i], piece: p }));
    }

    const back = shuffle(cellsOfRows(backRows(owner)), rng);
    const frontRows = homeRows(owner).filter(r => backRows(owner).indexOf(r) < 0);
    const front = shuffle(cellsOfRows(frontRows), rng);
    const fixed = pieces.filter(p => p.kind !== 'rank');
    const mobile = shuffle(pieces.filter(p => p.kind === 'rank'), rng);

    const pool = back.slice(fixed.length).concat(front);
    const out = [];
    fixed.forEach((p, i) => out.push({ idx: back[i], piece: p }));
    mobile.forEach((p, i) => out.push({ idx: pool[i], piece: p }));
    return out;
  }

  function placeDeployment(state, owner, rng) {
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (p && p.owner === owner) state.board[i] = null;
    }
    for (const item of deployment(owner, rng, state.backLimit)) {
      if (item.idx === undefined) continue;
      state.board[item.idx] = item.piece;
    }
    return state;
  }

  function newState(opts) {
    const o = opts || {};
    return {
      v: VERSION,
      phase: 'setup',            // setup | play | over
      turn: 'A',
      board: emptyBoard(),
      confirmed: { A: false, B: false },
      winner: null,
      draw: false,
      winReason: '',
      log: [],
      last: null,                // { from, to, attack }
      losses: { A: [], B: [] },  // losses[X] = X가 잃은 기물 (양측 공개)
      plies: 0,
      sinceCapture: 0,           // 마지막 교전 이후 수 (무승부 판정)
      mode: o.mode === 'ai' ? 'ai' : 'hotseat',
      humanSide: o.humanSide === 'B' ? 'B' : 'A',
      difficulty: o.difficulty || 'standard',
      /* 성격 선택 — null 이면 난이도의 기본 성격. 구 저장본에는 이 키가 없다. */
      doctrine: (o.doctrine === 'assault' || o.doctrine === 'balanced' || o.doctrine === 'methodical') ? o.doctrine : null,
      /* 변형 규칙 옵션: true면 폭탄·깃발을 후방 2열로 제한 */
      backLimit: o.backLimit !== false,
      /* 배치 방식 — 'manual'이면 예비 병력에서 직접 배치한다.
         이 필드가 없는 구 저장본은 'auto'(자동 배치)로 해석해 호환을 유지한다. */
      setupMode: o.setupMode === 'manual' ? 'manual' : 'auto',
      /* 아직 판에 올리지 않은 기물. 진영별로 분리해 상대 시점에 섞이지 않게 한다. */
      reserve: { A: [], B: [] }
    };
  }

  /* ── 조회 ───────────────────────────────────────────────────────────── */
  function isVisible(state, piece, viewer, forceReveal) {
    if (!piece) return false;
    if (forceReveal) return true;
    if (piece.owner === viewer) return true;
    return !!piece.known;
  }

  /* 이 상태를 "누구의 눈으로" 보여야 하는가 */
  function viewerOf(state) {
    if (state.mode === 'ai') return state.humanSide;
    return state.turn;
  }

  function mine(state, owner, kind) {
    return state.board.filter(p => p && p.owner === owner && (!kind || p.kind === kind));
  }

  function remaining(state, owner) {
    return state.board.filter(p => p && p.owner === owner).length;
  }

  /* ── 이동 ───────────────────────────────────────────────────────────── */
  function swingBlocked(p, from, to) {
    if (!p.swing) return false;
    return p.swing.key === pairKey(from, to) && p.swing.n >= SWING_LIMIT;
  }

  function legalTargets(state, idx) {
    const board = state.board;
    const p = board[idx];
    if (!p || p.kind !== 'rank') return [];

    const out = [];
    const r0 = rowOf(idx), c0 = colOf(idx);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    for (const d of dirs) {
      let r = r0 + d[0], c = c0 + d[1];
      while (r >= 0 && r < N && c >= 0 && c < N) {
        const j = r * N + c;
        if (LAKES.has(j)) break;                 // 호수는 진입·통과 불가
        const t = board[j];
        if (t) {
          if (t.owner !== p.owner && !swingBlocked(p, idx, j)) out.push(j);
          break;                                  // 기물을 뛰어넘을 수 없다
        }
        if (!swingBlocked(p, idx, j)) out.push(j);
        if (p.rank !== 2) break;                  // 정찰병만 직선 다칸 이동
        r += d[0]; c += d[1];
      }
    }
    return out;
  }

  /* ── 전투 ───────────────────────────────────────────────────────────── */
  function resolveCombat(att, def) {
    if (def.kind === 'flag') return { winner: 'att', code: 'flag' };
    if (def.kind === 'bomb') {
      return att.rank === 3
        ? { winner: 'att', code: 'defuse' }      // 공병만 폭탄을 해체한다
        : { winner: 'def', code: 'bomb' };
    }
    if (att.rank === 1 && def.rank === 10) return { winner: 'att', code: 'spy' };
    if (att.rank > def.rank) return { winner: 'att', code: 'rank' };
    if (att.rank < def.rank) return { winner: 'def', code: 'rank' };
    return { winner: 'both', code: 'rank' };
  }

  /* ── 하한 정보 (격퇴 추론) ────────────────────────────────────────────
     공격이 격퇴되면 **공격자도 무언가를 배운다.** 다만 정확한 계급이 아니라
     "내 것보다 강했다"는 관계뿐이다(물리 스트라테고와 동일). 이 관계를 버리지 않고
     `piece.intel` 에 하한으로 남겨, 상대가 합법적으로 추론할 수 있는 만큼만 보여 준다.

       · 깃발은 격퇴할 수 없다(공격자가 이긴다) → 격퇴는 곧 '깃발 아님'
       · 계급 기물이라면 공격자보다 강해야 한다  → minRank = 공격자 계급 + 1
       · 폭탄은 공병(3)에게만 해체된다           → 공병을 격퇴했다면 '폭탄 아님'
       · 원수(10)를 이기는 계급은 없다            → minRank > 10 이면 '폭탄 확정'

     intel 은 **상대가 아는 내용**이다. 소유자는 자기 기물의 정체를 이미 알므로
     표시 계층은 아군·공개 기물에는 이 배지를 쓰지 않는다. */
  const INTEL_MAX_RANK = 10;

  function intelAfterRepel(prev, attRank) {
    const base = prev || { minRank: 1, maybeBomb: true };
    /* 공병의 공격이 격퇴되었다면 폭탄이 아니다(폭탄은 공병에게 해체된다) */
    const maybeBomb = base.maybeBomb !== false && attRank !== 3;
    /* 이 값을 넘는 계급이어야 격퇴가 성립한다. 10을 넘으면 계급 기물은 불가능하다. */
    const floor = attRank + 1;
    return {
      minRank: Math.max(base.minRank || 1, floor),
      maybeBomb: !!maybeBomb
    };
  }

  /* 배지 문구 — 셀 안에 들어가야 하므로 짧게. ◆는 폭탄 가능성 표시 */
  function intelLabel(intel) {
    if (!intel) return '';
    if (intel.minRank > INTEL_MAX_RANK) return '폭탄';
    const bound = intel.minRank - 1;
    return (intel.maybeBomb ? '◆>' : '>') + bound;
  }

  /* 계급 번호를 이름과 함께 표기한다 — "하사(4)".
     배지의 숫자만 보고는 그 계급이 무엇인지 알 수 없으므로,
     툴팁·스크린리더 문구에서는 반드시 이름을 병기한다. */
  function rankWithName(rank) {
    const nm = rankName(rank);
    return nm === '—' ? String(rank) : nm + '(' + rank + ')';
  }

  /* 툴팁·스크린리더용 설명 */
  function intelTitle(intel) {
    if (!intel) return '';
    if (intel.minRank > INTEL_MAX_RANK) {
      return '이 기물은 폭탄입니다 (모든 계급을 격퇴)';
    }
    /* minRank <= 10 이므로 bound 는 0~9 범위다. 방어적으로 한 번 더 묶는다. */
    const bound = Math.min(intel.minRank - 1, INTEL_MAX_RANK - 1);
    const named = rankWithName(bound);
    const above = rankWithName(bound + 1) + ' 이상';
    return intel.maybeBomb
      ? '이 기물은 ' + named + '보다 강하거나 폭탄입니다 (' + above + ')'
      : '이 기물은 ' + named + '보다 강합니다 — ' + above + ', 폭탄 아님';
  }


  /* ── 로그: 구조화 저장 + 뷰어별 리댁션 ─────────────────────────────── */
  function logEntry(state, entry) {
    entry.n = state.plies;
    state.log.push(entry);
    if (state.log.length > 240) state.log.splice(0, state.log.length - 240);
  }

  function notice(state, text, cls) {
    logEntry(state, { actor: '—', type: 'notice', text: text, cls: cls || '' });
  }

  /* ── 정보 공개 원칙 (B안) ─────────────────────────────────────────────
     정체가 공개되는 것은 **판을 떠난 기물**뿐이다.
     물리 스트라테고에서도 제거된 기물만 뒤집히고, 교전에서 살아남은 기물은
     상대에게 계속 은폐된다(상대가 아는 것은 "내 것보다 강했다"는 관계뿐).

     · 조용한 이동            → 위치 변화만 공개
     · 교전, 양측 생존 불가    → 제거된 기물의 정체는 양측에 공개
     · 교전, 한쪽만 생존       → 생존자의 정체는 상대에게 비공개

     따라서 생존 기물의 이름은 (a) 제거되었거나 (b) 이미 공개되었거나
     (c) 뷰어 자신의 기물일 때만 표시하고, 그 외에는 '적 병력'으로 익명화한다. */
  function logText(entry, viewer) {
    if (entry.type === 'notice' || entry.type === 'over') return entry.text || '';

    if (entry.type === 'move') {
      const mine = entry.actor === viewer;
      const who = (mine || entry.actorWasKnown) ? entry.actorLabel : '적 병력';
      return who + ' ' + sq(entry.from) + ' → ' + sq(entry.to);
    }

    if (entry.type === 'clash') {
      const to = sq(entry.to);
      const dOwner = entry.defOwner || other(entry.actor);
      /* 레거시 기록: B안 이전 스키마로 저장된 대국은 당시에 양측 정체가
         실제로 공개되었다. 이미 일어난 공개를 소급해 감추면 기록이 왜곡되므로
         그대로 표시한다(교전 표시 필드가 없으면 레거시로 판정). */
      const legacy = typeof entry.defDied !== 'boolean';

      const nameOf = (label, owner, died, wasKnown) => {
        if (legacy) return label;
        if (owner === viewer || died === true || wasKnown === true) return label;
        return '적 병력';
      };

      const a = nameOf(entry.actorLabel, entry.actor, entry.attDied, entry.actorWasKnown);
      const d = nameOf(entry.defLabel, dOwner, entry.defDied, entry.defWasKnown);

      if (entry.code === 'flag') return a + ' → ' + to + ' · 깃발 점령';
      if (entry.code === 'defuse') return a + ' → ' + to + ' · 폭탄 해체';
      if (entry.code === 'spy') return a + ' → ' + to + ' · 원수 암살';
      if (entry.result === 'att') return a + ' → ' + to + ' · ' + d + ' 제거';
      if (entry.result === 'def') return a + ' → ' + to + ' · ' + d + '에 격퇴';
      return a + ' ↔ ' + d + ' · ' + to + ' 양측 제거';
    }
    return entry.text || '';
  }

  function logClass(entry) {
    if (entry.type === 'notice' || entry.type === 'over') return entry.cls || '';
    if (entry.type === 'clash') {
      if (entry.code === 'flag') return 'flag';
      return 'kill';
    }
    return '';
  }

  function finish(state, winner, reason) {
    state.phase = 'over';
    state.winner = winner;
    state.draw = winner === null;
    state.winReason = reason;
    logEntry(state, {
      actor: '—', type: 'over', cls: 'flag',
      text: winner === null
        ? '무승부 · ' + reason
        : (SIDE[winner] ? SIDE[winner].name : winner) + ' 승리 · ' + reason
    });
  }

  function finishDraw(state, reason) {
    finish(state, null, reason);
  }

  /* ── 이동 적용 ──────────────────────────────────────────────────────── */
  function applyMove(state, from, to) {
    if (state.phase !== 'play') return { ok: false, msg: '전투 단계가 아닙니다.' };
    if (from === to) return { ok: false, msg: '출발 칸과 도착 칸이 같습니다.' };
    const att = state.board[from];
    if (!att) return { ok: false, msg: '출발 칸이 비어 있습니다.' };
    if (att.owner !== state.turn) return { ok: false, msg: '자기 병력만 움직일 수 있습니다.' };
    if (att.kind !== 'rank') return { ok: false, msg: '폭탄과 깃발은 이동할 수 없습니다.' };
    if (legalTargets(state, from).indexOf(to) < 0) {
      return { ok: false, msg: '이동할 수 없는 칸입니다.', reason: 'illegal' };
    }

    const def = state.board[to];
    const result = { ok: true, from: from, to: to, attack: !!def, killed: false, flashTo: null };
    const actorWasKnown = !!att.known;

    state.plies += 1;
    if (!def) {
      state.board[to] = att;
      state.board[from] = null;
      logEntry(state, {
        actor: att.owner, type: 'move', from: from, to: to,
        actorLabel: pieceLabel(att), actorWasKnown: actorWasKnown
      });
      touchSwing(att, from, to);
      state.last = { from: from, to: to, attack: false };
      result.next = other(state.turn);
    } else {
      const res = resolveCombat(att, def);
      const defWasKnown = !!def.known;
      result.flashTo = to;
      result.outcome = res;

      /* 판을 떠난(=제거된) 기물만 정체를 공개한다. 생존자에 known을 켜면
         상대가 그 계급을 그대로 읽게 되므로, 생존 기물은 은폐를 유지한다. */
      const attDied = res.winner === 'def' || res.winner === 'both';
      const defDied = res.winner === 'att' || res.winner === 'both';
      result.attDied = attDied;
      result.defDied = defDied;

      if (res.winner === 'att') {
        state.board[to] = att;
        state.board[from] = null;
        def.known = true;                        // 제거된 수비 기물 → 공개
        state.losses[def.owner].push(def);
        result.killed = true;
        touchSwing(att, from, to);
      } else if (res.winner === 'def') {
        state.board[from] = null;
        att.known = true;                        // 제거된 공격 기물 → 공개
        state.losses[att.owner].push(att);
        result.killed = true;

        /* 격퇴는 정확한 계급을 알려 주지 않는다. 다만 "내 것보다 강했다"는
           관계는 합법적인 추론이므로 하한 정보로 누적해 둔다(C안).
           깃발은 절대 격퇴하지 못하므로 이 시점에 '깃발 아님'도 확정된다. */
        if (def.kind !== 'flag') {
          def.intel = intelAfterRepel(def.intel, att.rank);
          result.intel = def.intel;
        }
      } else {
        state.board[from] = null;
        state.board[to] = null;
        att.known = true;                        // 양측 모두 제거 → 양측 공개
        def.known = true;
        state.losses[def.owner].push(def);
        state.losses[att.owner].push(att);
        result.killed = true;
      }

      logEntry(state, {
        actor: att.owner, type: 'clash', from: from, to: to,
        actorLabel: pieceLabel(att), defLabel: pieceLabel(def),
        actorWasKnown: actorWasKnown, defWasKnown: defWasKnown,
        defOwner: def.owner, attDied: attDied, defDied: defDied,
        code: res.code, result: res.winner
      });

      state.last = { from: from, to: to, attack: true };

      if (res.code === 'flag') {
        result.gameOver = true;
        finish(state, att.owner, '깃발 점령');
        return result;
      }
    }

    /* 교전이 있었는가 — 무승부 판정의 기준 */
    if (result.killed) state.sinceCapture = 0;
    else state.sinceCapture = (state.sinceCapture || 0) + 1;

    /* 차례 이전 — 다음 진영이 움직일 수 없다면 이전 진영 승리 */
    const prev = state.turn;
    state.turn = other(prev);
    result.next = state.turn;

    if (!hasMoves(state, state.turn)) {
      result.gameOver = true;
      finish(state, prev, '상대 병력 전멸');
      return result;
    }

    /* 장기 무교전 — 승부가 나지 않는 순환을 끊는다 */
    if (state.sinceCapture >= DRAW_PLIES) {
      result.gameOver = true;
      finishDraw(state, '무교전 ' + DRAW_PLIES + '수');
    }
    return result;
  }

  function touchSwing(p, from, to) {
    const key = pairKey(from, to);
    if (p.swing && p.swing.key === key) p.swing.n += 1;
    else p.swing = { key: key, n: 1 };
  }

  function hasMoves(state, owner) {
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (p && p.owner === owner && legalTargets(state, i).length) return true;
    }
    return false;
  }

  /* ── 수동 배치 (예비 병력) ───────────────────────────────────────────── */
  /* 진영 홈 구역은 4열 × 10칸 = 40칸, 기물도 정확히 40기다.
     따라서 교환(swap)과 빈 칸 이동(move)을 합치면 진영 안의 모든 배치에 도달한다. */
  function reserveOf(state, owner) {
    if (!state.reserve) state.reserve = { A: [], B: [] };
    if (!Array.isArray(state.reserve[owner])) state.reserve[owner] = [];
    return state.reserve[owner];
  }

  /* 이 기물이 이 칸에 놓일 수 있는가 — 호수·진영·후방 제한을 한 곳에서 판정한다.
     배치 입력(클릭·드래그)과 후보 칸 강조가 모두 이 함수를 쓰므로 판정이 갈리지 않는다. */
  function canSitAt(state, owner, piece, idx) {
    if (!piece) return false;
    if (typeof idx !== 'number' || idx < 0 || idx >= N * N) return false;
    if (LAKES.has(idx)) return false;
    if (homeRows(owner).indexOf(rowOf(idx)) < 0) return false;
    if (state.backLimit !== false && piece.kind !== 'rank' &&
        backRows(owner).indexOf(rowOf(idx)) < 0) return false;
    return true;
  }

  function seatRefusal(state, owner, piece, idx) {
    if (LAKES.has(idx)) return '호수에는 배치할 수 없습니다.';
    if (homeRows(owner).indexOf(rowOf(idx)) < 0) {
      return '자기 진영 4열 안에만 배치할 수 있습니다.';
    }
    if (state.backLimit !== false && piece.kind !== 'rank' &&
        backRows(owner).indexOf(rowOf(idx)) < 0) {
      return '폭탄과 깃발은 후방 2열 안에만 배치할 수 있습니다.';
    }
    return '배치할 수 없는 칸입니다.';
  }

  /* 수동 배치 시작 — 판 위의 내 기물을 모두 예비 병력으로 되돌린다.
     새 게임 직후에는 판이 비어 있어 되돌릴 기물이 없다. 그대로 두면 예비 병력이
     0기가 되어 배치 자체가 불가능해지므로, 편성표를 기준으로 빈 자리를 채운다.
     이미 존재하는 기물은 id로 재사용해 정체 공개 여부 등 상태를 보존한다. */
  function deployStart(state, owner) {
    const held = {};
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (p && p.owner === owner) { held[p.id] = p; state.board[i] = null; }
    }
    for (const p of reserveOf(state, owner).slice()) {
      if (p && p.owner === owner) held[p.id] = p;
    }
    /* makePieces는 편성표 순서대로 id를 매기므로 예비 병력 표시 순서도 안정적이다 */
    state.reserve[owner] = makePieces(owner).map(canon => held[canon.id] || canon);
    state.setupMode = 'manual';
    return state;
  }

  /* 예비 병력 → 판 */
  function deployPlace(state, owner, pieceId, to) {
    if (state.phase !== 'setup') return { ok: false, msg: '배치 단계가 아닙니다.' };
    const res = reserveOf(state, owner);
    let k = -1;
    for (let i = 0; i < res.length; i++) if (res[i].id === pieceId) { k = i; break; }
    if (k < 0) return { ok: false, msg: '예비 병력에 없는 기물입니다.' };
    const p = res[k];
    if (state.board[to]) {
      return { ok: false, msg: '이미 기물이 있는 칸입니다. 그 기물을 먼저 수거하십시오.' };
    }
    if (!canSitAt(state, owner, p, to)) {
      return { ok: false, msg: seatRefusal(state, owner, p, to) };
    }
    res.splice(k, 1);
    state.board[to] = p;
    return { ok: true, msg: '', piece: p };
  }

  /* 판 → 예비 병력 (한 기) */
  function deployRecall(state, owner, from) {
    if (state.phase !== 'setup') return { ok: false, msg: '배치 단계가 아닙니다.' };
    const p = state.board[from];
    if (!p || p.owner !== owner) return { ok: false, msg: '자기 기물만 수거할 수 있습니다.' };
    state.board[from] = null;
    reserveOf(state, owner).push(p);
    return { ok: true, msg: '', piece: p };
  }

  /* 판 → 예비 병력 (전부) */
  function deployRecallAll(state, owner) {
    if (state.phase !== 'setup') return { ok: false, msg: '배치 단계가 아닙니다.' };
    deployStart(state, owner);
    return { ok: true, msg: '', reserve: reserveOf(state, owner).length };
  }

  /* 판 안에서 빈 칸으로 이동 */
  function deployMove(state, owner, from, to) {
    if (state.phase !== 'setup') return { ok: false, msg: '배치 단계가 아닙니다.' };
    if (from === to) return { ok: false, msg: '같은 칸입니다.' };
    const p = state.board[from];
    if (!p || p.owner !== owner) return { ok: false, msg: '자기 병력만 옮길 수 있습니다.' };
    if (state.board[to]) return { ok: false, msg: '빈 칸으로만 옮길 수 있습니다.' };
    if (!canSitAt(state, owner, p, to)) {
      return { ok: false, msg: seatRefusal(state, owner, p, to) };
    }
    state.board[from] = null;
    state.board[to] = p;
    return { ok: true, msg: '', piece: p };
  }

  /* 진영 전체를 무작위로 다시 배치 — 예비 병력까지 포함해 40기를 새로 뽑는다 */
  function deployRandom(state, owner, rng) {
    const items = deployment(owner, rng, state.backLimit);
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (p && p.owner === owner) state.board[i] = null;
    }
    reserveOf(state, owner).length = 0;
    for (const it of items) {
      if (it.idx !== undefined) state.board[it.idx] = it.piece;
    }
    state.setupMode = 'auto';
    return state;
  }

  function deployStatus(state, owner) {
    const reserve = reserveOf(state, owner).length;
    let placed = 0;
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (p && p.owner === owner) placed++;
    }
    return {
      total: TOTAL_PIECES,
      placed: placed,
      reserve: reserve,
      complete: reserve === 0 && placed === TOTAL_PIECES
    };
  }

  /* ── 배치 단계 조작 ─────────────────────────────────────────────────── */
  function swapPieces(state, owner, a, b) {
    if (state.phase !== 'setup') return { ok: false, msg: '배치 단계가 아닙니다.' };
    if (a === b) return { ok: false, msg: '같은 칸입니다.' };
    const pa = state.board[a], pb = state.board[b];
    if (!pa || pa.owner !== owner) return { ok: false, msg: '자기 병력만 재배치할 수 있습니다.' };
    if (!pb || pb.owner !== owner) return { ok: false, msg: '같은 진영 기물끼리만 교환할 수 있습니다.' };

    /* 후방 제한이 켜져 있을 때만 폭탄·깃발의 열을 제약한다 */
    if (state.backLimit !== false) {
      const back = backRows(owner);
      const ra = rowOf(a), rb = rowOf(b);
      const needsBack = p => p.kind !== 'rank';

      if (needsBack(pa) && back.indexOf(rb) < 0) {
        return { ok: false, msg: '폭탄과 깃발은 후방 2열 안에서만 옮길 수 있습니다.' };
      }
      if (needsBack(pb) && back.indexOf(ra) < 0) {
        return { ok: false, msg: '폭탄과 깃발은 후방 2열 안에서만 옮길 수 있습니다.' };
      }
    }

    state.board[a] = pb;
    state.board[b] = pa;
    return { ok: true, msg: '' };
  }

  function confirmSetup(state) {
    if (state.phase !== 'setup') return { ok: false, msg: '배치 단계가 아닙니다.' };
    /* 수동 배치에서는 40기를 모두 올린 뒤에만 확정할 수 있다.
       자동 배치 상태(구 저장본 포함)는 이미 전부 배치되어 있으므로 검사를 건너뛴다. */
    if (state.setupMode === 'manual') {
      const st = deployStatus(state, state.turn);
      if (!st.complete) {
        return {
          ok: false,
          msg: '예비 병력 ' + st.reserve + '기가 남아 있습니다. 40기를 모두 배치한 뒤 확정하십시오.'
        };
      }
    }
    state.confirmed[state.turn] = true;

    if (state.turn === 'A') {
      state.turn = 'B';
      return { ok: true, next: 'B', phase: 'setup' };
    }
    state.phase = 'play';
    state.turn = 'A';
    notice(state, '양측 배치 완료 · 전투 개시', 'flag');
    return { ok: true, next: 'A', phase: 'play' };
  }

  function forfeit(state, side) {
    if (state.phase === 'over') return { ok: false, msg: '이미 종료되었습니다.' };
    finish(state, other(side), (SIDE[side] ? SIDE[side].name : side) + ' 기권');
    return { ok: true };
  }

  function summarizeLosses(list) {
    if (!list || !list.length) return '—';
    return list.map(pieceLabel).join(' · ');
  }

  /* ── 저장 / 복원 ────────────────────────────────────────────────────── */
  function save(state) {
    const out = {
      v: VERSION,
      phase: state.phase,
      turn: state.turn,
      board: state.board,
      confirmed: state.confirmed,
      winner: state.winner,
      winReason: state.winReason,
      log: state.log.slice(-80),
      last: state.last,
      losses: state.losses,
      plies: state.plies,
      sinceCapture: state.sinceCapture || 0,
      draw: !!state.draw,
      mode: state.mode,
      humanSide: state.humanSide,
      difficulty: state.difficulty,
      backLimit: state.backLimit !== false
    };
    /* 수동 배치 상태만 기록한다. 자동 배치(구 저장본 포함)에는 키를 만들지 않아
       기존 대국 기록의 저장 → 복원 왕복이 바이트 단위로 동일하게 유지된다. */
    if (state.setupMode === 'manual') out.setupMode = 'manual';
    /* 성격을 고른 경우에만 키를 만든다 — 고르지 않은(기본) 대국의 저장은 이전과 바이트가 같다 */
    if (state.doctrine) out.doctrine = state.doctrine;
    const rA = (state.reserve && state.reserve.A) || [];
    const rB = (state.reserve && state.reserve.B) || [];
    if (rA.length || rB.length) out.reserve = { A: rA, B: rB };
    return out;
  }

  function isValidPiece(p) {
    if (!p || typeof p !== 'object') return false;
    if (p.owner !== 'A' && p.owner !== 'B') return false;
    if (['rank', 'bomb', 'flag'].indexOf(p.kind) < 0) return false;
    if (p.kind === 'rank' && typeof p.rank !== 'number') return false;
    return typeof p.id === 'string';
  }

  const LOG_TYPES = ['move', 'clash', 'notice', 'over'];

  function load(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.v !== VERSION) return null;
    if (!Array.isArray(raw.board) || raw.board.length !== N * N) return null;
    if (['setup', 'play', 'over'].indexOf(raw.phase) < 0) return null;
    if (raw.turn !== 'A' && raw.turn !== 'B') return null;

    const board = raw.board.map(p => {
      if (p === null) return null;
      if (!isValidPiece(p)) return null;
      const out = {
        id: p.id,
        owner: p.owner,
        kind: p.kind,
        rank: p.rank === undefined ? null : p.rank,
        name: p.name || (p.kind === 'rank' ? rankName(p.rank) : pieceLabel(p)),
        known: !!p.known,
        swing: p.swing && typeof p.swing.n === 'number' &&
               typeof p.swing.key === 'string' ? { key: p.swing.key, n: p.swing.n } : null
      };
      /* C안: 격퇴로 누적된 하한 정보. 구 스키마처럼 필드가 없으면 **키를 만들지 않는다.**
         그래야 저장 → 복원 왕복이 레거시 데이터에서도 완전히 동일하게 유지된다
         (없는 필드를 null로 채우면 복원 결과가 원본과 달라진다). */
      if (p.intel && typeof p.intel.minRank === 'number') {
        out.intel = { minRank: p.intel.minRank, maybeBomb: p.intel.maybeBomb !== false };
      }
      return out;
    });

    const state = newState({
      mode: raw.mode, humanSide: raw.humanSide, difficulty: raw.difficulty,
      doctrine: raw.doctrine, backLimit: raw.backLimit
    });
    state.phase = raw.phase;
    state.turn = raw.turn;
    state.board = board;
    state.confirmed = raw.confirmed && typeof raw.confirmed === 'object'
      ? { A: !!raw.confirmed.A, B: !!raw.confirmed.B } : { A: false, B: false };
    state.winner = raw.winner === 'A' || raw.winner === 'B' ? raw.winner : null;
    state.draw = raw.draw === true || (raw.phase === 'over' && state.winner === null);
    state.winReason = typeof raw.winReason === 'string' ? raw.winReason : '';
    state.log = Array.isArray(raw.log)
      ? raw.log.filter(e => e && LOG_TYPES.indexOf(e.type) >= 0 && typeof e.n === 'number')
      : [];
    state.last = raw.last && typeof raw.last.from === 'number' &&
      typeof raw.last.to === 'number' ? raw.last : null;
    state.losses = {
      A: Array.isArray(raw.losses && raw.losses.A) ? raw.losses.A.filter(isValidPiece) : [],
      B: Array.isArray(raw.losses && raw.losses.B) ? raw.losses.B.filter(isValidPiece) : []
    };
    state.plies = typeof raw.plies === 'number' ? raw.plies : 0;
    state.sinceCapture = typeof raw.sinceCapture === 'number' ? raw.sinceCapture : 0;
    /* 수동 배치 복원 — 없으면 자동 배치로 해석해 구 저장본을 그대로 살린다 */
    state.setupMode = raw.setupMode === 'manual' ? 'manual' : 'auto';
    const cleanReserve = list => (Array.isArray(list) ? list.filter(isValidPiece) : []);
    state.reserve = {
      A: cleanReserve(raw.reserve && raw.reserve.A),
      B: cleanReserve(raw.reserve && raw.reserve.B)
    };
    return state;
  }

  /* ── 되돌리기 (스냅샷 + 지식 지문) ────────────────────────────────────
     정보 은닉 게임에서 되돌리기는 편의 기능이 아니라 **규칙 준수의 문제**다.
     교전으로 상대 기물의 정체나 하한 정보를 본 뒤 판을 되돌리면, 그 정보를
     공짜로 얻은 채 같은 국면을 다시 둘 수 있기 때문이다(물리 스트라테고에서도
     이미 뒤집힌 기물은 되돌릴 수 없다).

     그래서 복원 자체는 단순하지만, **복원 허용 여부는 "복원이 시야의 지식을
     훼손하는가"로 판정**한다. 판정을 규칙 나열이 아니라 지식 지문 비교로 두면
     새로운 정보 경로가 생겨도 판정이 자동으로 따라온다. */
  function cloneState(state) {
    /* 상태는 전부 JSON 직렬화 가능한 평범한 객체다(save/load 와 같은 전제).
       스냅샷은 저장소를 거치지 않으므로 load() 의 정규화를 거치지 않고
       원형 그대로 복제한다 — 되돌리기는 바이트 단위로 같아야 한다. */
    return JSON.parse(JSON.stringify(state));
  }

  /* 이 시야에서 **관측 가능한 은닉 정보**의 지문.
     위치는 언제나 공개 정보이므로 넣지 않는다(조용한 이동은 지문을 바꾸지 않는다).
     넣는 것은 교전으로만 바뀌는 사실들이다.
       · 모든 기물의 known  = 정체가 공개되었는가
       · 모든 기물의 intel  = 격퇴로 누적된 하한 정보
       · 양측 전과          = 잃은 기물 목록(전과는 양측 공개)

     **양측을 모두 넣는 것이 중요하다.** 아군 기물이 전사한 경우에도
     "상대 기물이 내 것보다 강하다"는 사실을 알게 되므로, 상대 기물만 보면
     그 정보 변화를 놓친다. */
  function knowledgeSignature(state) {
    const parts = [];
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (!p) continue;
      const intel = p.intel
        ? p.intel.minRank + (p.intel.maybeBomb ? 'b' : 'r')
        : '';
      parts.push(p.id + ':' + (p.known ? 'k' : '-') + ':' + intel);
    }
    parts.sort();
    const lostA = (state.losses.A || []).map(p => p.id).sort().join(',');
    const lostB = (state.losses.B || []).map(p => p.id).sort().join(',');
    return parts.join('|') + '//' + lostA + '//' + lostB;
  }

  /* target 으로 되돌리는 것이 관측된 정보를 훼손하는가. 훼손하면 되돌릴 수 없다.
       · 조용한 이동 → 위치만 바뀌므로 지문 동일 → 허용
       · 교전        → 전과·공개·하한 정보 중 최소 하나가 바뀜 → 거부

     교전을 넘는 되돌리기를 허용하면 **이중 이득**이 된다. 정체를 확인하고,
     잃은 기물까지 돌려받기 때문이다(공격해서 폭탄임을 알아낸 뒤 무르면
     정보와 기물을 모두 챙긴다). 물리 스트라테고에서도 뒤집힌 기물은 되돌릴 수 없다.

     한 번이라도 지식이 늘었다면 그 이전 국면으로는 영원히 돌아갈 수 없으므로,
     호출부는 거부 시 스택 전체를 폐기해야 한다. */
  function undoLeaksInfo(target, current) {
    if (!target || !current) return true;
    return knowledgeSignature(target) !== knowledgeSignature(current);
  }

  SG.Rules = {
    N: N, FILES: FILES, LAKES: LAKES, ROSTER: ROSTER, SIDE: SIDE,
    SWING_LIMIT: SWING_LIMIT, DRAW_PLIES: DRAW_PLIES, VERSION: VERSION,
    rowOf: rowOf, colOf: colOf, other: other, sq: sq, pairKey: pairKey, tag: tag,
    rankName: rankName, pieceLabel: pieceLabel, pieceGlyph: pieceGlyph,
    homeRows: homeRows, backRows: backRows, forwardDir: forwardDir,
    cellsOfRows: cellsOfRows,
    rngFrom: rngFrom, shuffle: shuffle, pick: pick,
    makePieces: makePieces, emptyBoard: emptyBoard,
    deployment: deployment, placeDeployment: placeDeployment, newState: newState,
    TOTAL_PIECES: TOTAL_PIECES,
    reserveOf: reserveOf, canSitAt: canSitAt, seatRefusal: seatRefusal,
    deployStart: deployStart, deployPlace: deployPlace, deployRecall: deployRecall,
    deployRecallAll: deployRecallAll, deployMove: deployMove,
    deployRandom: deployRandom, deployStatus: deployStatus,
    isVisible: isVisible, viewerOf: viewerOf, mine: mine, remaining: remaining,
    legalTargets: legalTargets, resolveCombat: resolveCombat,
    INTEL_MAX_RANK: INTEL_MAX_RANK,
    intelAfterRepel: intelAfterRepel, intelLabel: intelLabel, intelTitle: intelTitle,
    applyMove: applyMove, hasMoves: hasMoves,
    cloneState: cloneState, knowledgeSignature: knowledgeSignature,
    undoLeaksInfo: undoLeaksInfo,
    logText: logText, logClass: logClass, notice: notice, finish: finish,
    swapPieces: swapPieces, confirmSetup: confirmSetup, forfeit: forfeit,
    summarizeLosses: summarizeLosses,
    save: save, load: load
  };
})(typeof window !== 'undefined' ? window : globalThis);
