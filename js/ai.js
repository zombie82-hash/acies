/* =========================================================================
   Stratego FIELD PROTOCOL — AI 상대 진영
   불변 원칙: AI는 "공개 정보"만 사용한다.
     · 자기 기물의 정체
     · 전투로 드러난 상대 기물의 정체와 위치 (piece.known)
     · 상대가 잃은 기물 목록 (전사자 = 양측 공개)
   정체 미확인 상대 기물은 개연수 분포(belief)로만 다룬다.
   따라서 이 파일에는 "상대의 숨은 rank를 직접 읽어 수를 고르는" 경로가
   없으며, selftest.js가 그 사실을 두 상태 비교로 검증한다.
   ========================================================================= */
(function (global) {
  'use strict';

  const SG = global.SG || (global.SG = {});
  const R = SG.Rules;

  /* ── 난이도 프로필 ─────────────────────────────────────────────────── */
  /* 난이도는 아래 두 손잡이로만 정의한다. 2026-11-15 실측으로 보정했다.

       risk  — 이동 후 노출 위험을 얼마나 벌점으로 볼지.
               이 값이 클수록 승률이 **단조 감소**한다. 노출을 피하면 교전이
               줄고 진격이 억제되는데, 깃발 점령은 진격해야만 가능하므로
               승리 경로 자체가 줄어들기 때문이다. (회피 0 → 50%,
               0.55 → 28%, 1.1 → 22%, 2.5 → 14%)
               ⇒ 강한 난이도일수록 0에 가깝게 둔다.
       noise — 후보 수 점수의 탐색 잡음. 실측상 **강도에는 영향이 없고**
               (0/7/26/80 모두 50%와 구분 불가) 대국의 결말만 빠르게 한다
               (무승부 16% → 1.7%). 난이도의 강도는 이 값이 결정하지 않는다.

     이전 구현은 이 관계를 거꾸로 써서 veteran(회피 1.1)이 cadet(회피 0)보다
     약했다(정규 28.1%, 숙련 21.3% — Elo −164/−227, p<10⁻¹²). 보정 후
     신참→정규 58.9%, 정규→숙련 68.5%, 신참→숙련 77.6%
     (색 교대 짝지음, 매치업당 320국, 전건 p<0.05).
     측정 도구: tools/ai-balance.html */
  /* ── 성격 축 (doctrine) ──────────────────────────────────────────────
     risk 는 **강도**를 정한다. 그러나 risk 하나만 쓰면 세 난이도가 모두
     "같은 성격의 강도 차이"가 된다 — 실측(2026-11-15, tools/ai-style.html)에서
     교전률·전진량·대국 길이가 전부 같은 방향으로만 단조 증가했다.

     doctrine 은 **성격**을 정한다. 강도 축(risk)과 직교하도록 설계했다.

       trade    — 교전 기대값의 가중. 클수록 먼저 부딪친다.
       push     — 진격·중앙 장악의 가중. 클수록 밀어붙인다.
       conserve — 고가치 기물 전진 억제의 가중. 클수록 아낀다.
       probe    — 정찰병 원거리 탐색 가중. 클수록 정보를 먼저 얻는다.

     balanced 는 **모든 계수 1.0** 이다. 즉 standard 는 이 축이 도입되기
     전과 수가 완전히 동일하다(실측으로 검증한 강도 사다리를 건드리지 않는다).
     assault 는 부딪히고 아끼지 않는 성격, methodical 은 재고 먼저 캐는 성격이다. */
  const DOCTRINE = {
    balanced:   { trade: 1.00, push: 1.00, conserve: 1.00, probe: 1.00 },
    assault:    { trade: 1.15, push: 1.05, conserve: 0.60, probe: 0.75 },
    methodical: { trade: 1.00, push: 0.96, conserve: 1.25, probe: 1.35 }
  };

  /* 강도 5단계 — 약한 순서. cadet·standard·veteran 은 실측으로 보정한 기존 값이고
     **그대로 둔다**(저장된 대국과 강도 사다리를 보존). novice·adept 는 사이·바깥에 끼운
     값이며 risk 가 클수록 약하다는 관계(위 주석)를 따른다. 승률 사다리는 tools/ai-ladder.js 로 잰다. */
  const LEVELS = ['novice', 'cadet', 'standard', 'adept', 'veteran'];
  const PROFILES = {
    /* novice 는 blunder 1 — 전부 아무 수나 둔다. 실측상 신참(risk 1.40)도 반쯤 무작위한
       수준이라, risk 를 더 올려서는 신참과 구분되는 약한 단계를 만들 수 없었다. */
    novice:   { risk: 1.40, noise: 26, doctrine: 'assault', blunder: 1 },
    cadet:    { risk: 1.40, noise: 26, doctrine: 'assault' },
    standard: { risk: 0.55, noise: 7,  doctrine: 'balanced' },
    adept:    { risk: 0.10, noise: 5,  doctrine: 'balanced' },
    veteran:  { risk: 0.00, noise: 3,  doctrine: 'methodical' }
  };

  function levelOf(difficulty) {
    return LEVELS.indexOf(difficulty) >= 0 ? difficulty : 'standard';
  }

  function profileOf(difficulty) {
    return PROFILES[difficulty] || PROFILES.standard;
  }

  /* 성격은 난이도의 기본값을 쓰되, 사용자가 고른 성격(override)이 있으면 그것을 쓴다.
     override 가 없거나 모르는 값이면 기본값 — 기존 호출(인자 1개)과 수가 완전히 같다. */
  function doctrineOf(difficulty, override) {
    if (override && DOCTRINE[override]) return DOCTRINE[override];
    const p = profileOf(difficulty);
    return DOCTRINE[p.doctrine] || DOCTRINE.balanced;
  }

  /* ── 기물 가치 ─────────────────────────────────────────────────────── */
  /* 깃발은 점령 시 즉시 승리이므로 최고 가치. 다만 미확인 기물이 깃발일
     확률은 낮으므로 기대값이 탐색을 지배하지 않도록 1500으로 둔다. */
  const VALUE = {
    flag: 1500,
    bomb: 70,
    10: 110, 9: 85, 8: 62, 7: 46, 6: 32, 5: 24, 4: 18, 3: 26, 2: 12, 1: 30
  };

  function valueOf(p) {
    if (!p) return 0;
    if (p.kind === 'flag') return VALUE.flag;
    if (p.kind === 'bomb') return VALUE.bomb;
    return VALUE[p.rank] || 15;
  }

  /* ── 개연수 분포 ───────────────────────────────────────────────────── */
  /* 상대가 아직 보유한 "정체 미확인" 기물 구성 (위치 무관 주변 분포) */
  function belief(state, side) {
    const opp = R.other(side);
    const pool = {};
    for (const row of R.ROSTER) {
      pool[R.tag(row.kind, row.rank)] = {
        kind: row.kind, rank: row.rank, count: row.count
      };
    }

    const drop = p => {
      const key = R.tag(p.kind, p.rank);
      if (pool[key]) pool[key].count = Math.max(0, pool[key].count - 1);
    };

    for (const p of state.losses[opp] || []) drop(p);       // 전사자 = 공개
    for (const p of state.board) {
      if (p && p.owner === opp && p.known) drop(p);         // 노출된 생존자
    }

    const list = [];
    let total = 0;
    for (const key in pool) {
      if (pool[key].count > 0) { list.push(pool[key]); total += pool[key].count; }
    }
    return { list: list, total: total };
  }

  /* 국소 개연수 분포: 특정 칸에 있을 수 있는 미확인 기물의 구성.
     규칙 도출 — 후방 제한이 켜져 있으면 폭탄과 깃발은 이동할 수 없으므로
     영원히 자기 후방 2열에만 존재한다. 따라서 후방열 밖 미확인 기물이
     폭탄·깃발일 확률은 0이고, 후방열 안쪽은 그만큼 가중된다.
     후방 제한이 꺼져 있으면 이 연역이 성립하지 않으므로, 폭탄·깃발이
     진영 4열 어디에나 있을 수 있다고 보고 위치 무관 분포를 그대로 쓴다.
     어느 쪽이든 숨은 정보를 읽는 것이 아니라 규칙에서 연역한 추론이다.

     C안 — 격퇴로 누적된 하한 정보(piece.intel)도 같은 성격의 연역이다.
     "공격자보다 강했다"는 사실만 반영하며, 정확한 계급을 읽지 않는다. */
  function localBelief(state, side, idx, base) {
    const opp = R.other(side);
    const b = base || belief(state, side);
    const copy = item => ({ kind: item.kind, rank: item.rank, count: item.count });

    let list;
    if (state.backLimit === false) {
      /* 위치 연역은 불가하지만 하한 정보는 위치와 무관하게 성립한다 */
      list = b.list.map(copy);
    } else {
      const inBack = R.backRows(opp).indexOf(R.rowOf(idx)) >= 0;
      if (inBack) {
        list = b.list.map(item => ({
          kind: item.kind, rank: item.rank,
          count: (item.kind === 'bomb' || item.kind === 'flag') ? item.count * 2 : item.count
        }));
      } else {
        list = b.list.filter(item => item.kind === 'rank').map(copy);
      }
    }

    /* 하한 정보로 후보를 좁힌다 */
    const p = state.board[idx];
    if (p && p.owner === opp && p.intel) list = applyIntel(list, p.intel);

    let total = 0;
    for (const item of list) total += item.count;
    return { list: list, total: total };
  }

  /* 격퇴 추론을 분포에 반영한다.
     · 깃발은 공격자를 이기지 못한다 → 격퇴당한 기물은 깃발이 아니다
     · 계급 기물이라면 공격자보다 강해야 한다 → rank >= minRank
     · 공병의 공격을 격퇴했다면 폭탄이 아니다 → maybeBomb === false
     · minRank가 10을 넘으면 어떤 계급도 불가능하다 → 폭탄만 남는다 */
  function applyIntel(list, intel) {
    const minRank = typeof intel.minRank === 'number' ? intel.minRank : 1;
    const maybeBomb = intel.maybeBomb !== false;
    return list.filter(item => {
      if (item.kind === 'flag') return false;              // 격퇴 불가
      if (item.kind === 'bomb') return maybeBomb;
      if (item.kind === 'rank') return item.rank >= minRank;
      return false;
    });
  }


  /* 미확인 기물과 충돌할 때의 기대 손익 (att 관점) */
  function expectClash(att, beliefSet) {
    if (!beliefSet.total) return { ev: 0, winP: 0.5, dieP: 0.5 };
    let ev = 0, winP = 0, dieP = 0;
    for (const b of beliefSet.list) {
      const w = b.count / beliefSet.total;
      const res = R.resolveCombat(att, { kind: b.kind, rank: b.rank });
      if (res.winner === 'att') { ev += w * valueOf(b); winP += w; }
      else if (res.winner === 'def') { ev -= w * valueOf(att); dieP += w; }
      else { ev += w * (valueOf(b) - valueOf(att)); dieP += w; }
    }
    return { ev: ev, winP: winP, dieP: dieP };
  }

  /* 정체가 공개된 상대 기물과의 충돌 손익 */
  function knownClash(att, def) {
    const res = R.resolveCombat(att, def);
    if (res.winner === 'att') return { ev: valueOf(def), winP: 1, dieP: 0 };
    if (res.winner === 'def') return { ev: -valueOf(att), winP: 0, dieP: 1 };
    return { ev: valueOf(def) - valueOf(att), winP: 0.5, dieP: 0.5 };
  }

  const isAdjacent = (a, b) =>
    (Math.abs(R.rowOf(a) - R.rowOf(b)) + Math.abs(R.colOf(a) - R.colOf(b))) === 1;

  /* ── 노출 위험 ─────────────────────────────────────────────────────── */
  /* 우리 기물이 idx로 이동한 뒤, 상대가 그 칸을 가져갈 수 있는가.
     상대 기물의 정체는 원칙적으로 모르므로(노출되지 않았다면) 개연수
     분포로 기대 손실을 계산한다. 우리 기물의 가치는 우리 정보이므로
     실제 값을 쓴다. 두 경우 모두 숨은 상대 계급을 직접 참조하지 않는다. */
  function exposureRisk(state, side, idx, base) {
    const board = state.board;
    const mover = board[idx];
    if (!mover) return 0;

    const opp = R.other(side);
    const myVal = valueOf(mover);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let risk = 0;

    for (const d of dirs) {
      let r = R.rowOf(idx) + d[0], c = R.colOf(idx) + d[1];
      let step = 1;

      while (r >= 0 && r < 10 && c >= 0 && c < 10) {
        const j = r * 10 + c;
        if (R.LAKES.has(j)) break;

        const p = board[j];
        if (p) {
          if (p.owner === opp) {
            /* 이 적이 우리 mover를 이길 확률 */
            let pWin;
            if (p.known) {
              const res = R.resolveCombat(p, mover);
              pWin = res.winner === 'att' ? 1 : res.winner === 'both' ? 0.5 : 0;
            } else {
              const lb = localBelief(state, side, j, base);
              pWin = lb.total
                ? expectClashAgainst(lb, mover)
                : 0;
            }
            /* 정찰병만 원거리 타격이 가능하므로, 2칸 이상 거리는 확률로 감쇠 */
            const reach = step === 1 ? 1 : scoutProbability(state, side, j, base) * 0.9;
            risk += pWin * reach * myVal;
          }
          break;                                   // 기물 뒤는 보이지 않는다
        }

        r += d[0]; c += d[1]; step += 1;
      }
    }
    return risk;
  }

  /* 분포를 공격자로, 우리 기물을 수비자로 두었을 때 상대가 이길 확률 */
  function expectClashAgainst(beliefSet, def) {
    if (!beliefSet.total) return 0;
    let p = 0;
    for (const b of beliefSet.list) {
      const w = b.count / beliefSet.total;
      const res = R.resolveCombat({ kind: b.kind, rank: b.rank }, def);
      if (res.winner === 'att') p += w;
      else if (res.winner === 'both') p += w * 0.5;
    }
    return p;
  }

  /* 그 칸의 미확인 적이 정찰병(2)일 확률 */
  function scoutProbability(state, side, idx, base) {
    const b = base || belief(state, side);
    const lb = localBelief(state, side, idx, b);
    if (!lb.total) return 0;
    let n = 0;
    for (const item of lb.list) if (item.kind === 'rank' && item.rank === 2) n += item.count;
    return n / lb.total;
  }

  /* ── 후보 수 점수 (공개 정보만 사용) ───────────────────────────────── */
  /* 전진량: 상대 진영 쪽으로 나아간 칸 수.
     A는 행이 줄어드는 방향이 전진(forwardDir = -1),
     B는 행이 늘어나는 방향이 전진(forwardDir = +1). */
  function advanceOf(side, from, to) {
    return (R.rowOf(from) - R.rowOf(to)) * R.forwardDir(side) * -1;
  }

  function scoreMove(state, side, from, to, base, level, doctrine) {
    const prof = profileOf(level);
    const doc = doctrineOf(level, doctrine);
    const att = state.board[from];
    const def = state.board[to];
    const attVal = valueOf(att);
    let score = 0;

    if (def) {
      if (def.known) {
        const clash = knownClash(att, def);
        score += clash.ev * doc.trade;                       // 성격: 교전 기대값
        if (def.kind === 'flag') score += 50000;             // 공개된 깃발 → 즉승 (불변)
        if (att.rank === 3 && def.kind === 'bomb') score += 40 * doc.trade;
      } else {
        score += expectClash(att, localBelief(state, side, to, base)).ev * doc.trade;
        if (att.rank === 2) score += 3;                      // 정찰병 교환은 이득
      }
    } else {
      const advance = advanceOf(side, from, to);
      const central = 4 - Math.abs(R.colOf(to) - 4.5);
      score += (advance * 2.2 + central * 0.9) * doc.push;    // 성격: 진격·중앙

      /* 고가치 기물은 무의미한 전진을 삼간다 */
      if (attVal > 60 && advance > 0) score -= advance * 1.8 * doc.conserve;

      /* 상대 진영 침투는 압박 */
      if (R.homeRows(R.other(side)).indexOf(R.rowOf(to)) >= 0) score += 6 * doc.push;
    }

    /* 성격: 정찰병 원거리 탐색 — 정보를 먼저 얻는 성향.
       balanced(1.0)에서 **정확히 0** 이 되도록 (계수 − 1) 형태로만 더한다.
       그래야 표준 난이도의 수가 성격 축 도입 전과 완전히 동일하다. */
    if (doc.probe !== 1) {
      const dist = Math.abs(R.rowOf(from) - R.rowOf(to))
                 + Math.abs(R.colOf(from) - R.colOf(to));
      if (att.rank === 2 && dist > 1) {
        score += (doc.probe - 1) * dist * 2.0;
      }
    }

    /* 이동 후 노출 위험 — 프로필의 risk 계수로 벌점을 준다.
       risk가 클수록 수동적으로 변해 승률이 떨어진다(위 PROFILES 주석 참조). */
    if (prof.risk > 0) {
      const risk = exposureRisk(state, side, to, base);
      score -= risk * prof.risk;
    }

    /* 교전 유도 — 무교전이 길어지면 신중함을 낮추고 접촉을 재촉한다.
       (양측이 서로 피하기만 하면 대국이 진전되지 않으므로 필요하다.) */
    const idle = state.sinceCapture || 0;
    if (idle > 0) {
      const urgency = Math.min(3, idle / 40);                // 120수 이후 최대
      const advance = R.rowOf(from) - R.rowOf(to);           // 어느 쪽이든 전진
      score += Math.abs(advance) * urgency * 3.0;
      if (def) score += urgency * 14;                        // 접촉 자체를 가산
      /* 신중함을 점진적으로 해제 — 위험을 보는 난이도에서만 의미가 있다 */
      if (prof.risk > 0 && idle > 60) {
        const relief = Math.min(1, (idle - 60) / 120);
        score += exposureRisk(state, side, to, base) * relief * 0.8;
      }
    }

    /* 난이도별 탐색 잡음 — 강도가 아니라 결말 속도를 조절한다 */
    score += (Math.random() - 0.5) * prof.noise;

    return score;
  }

  function candidateMoves(state, side) {
    const out = [];
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (!p || p.owner !== side || p.kind !== 'rank') continue;
      for (const t of R.legalTargets(state, i)) out.push({ from: i, to: t });
    }
    return out;
  }

  function chooseMove(state, side, difficulty, doctrine) {
    const level = levelOf(difficulty);
    const moves = candidateMoves(state, side);
    if (!moves.length) return null;

    /* 실수율 — 약한 단계만 가끔 아무 수나 둔다. 0 이면 난수를 쓰지 않아
       기존 단계의 수는 그대로다(재현성·강도 사다리 보존). */
    const prof = profileOf(level);
    if (prof.blunder > 0 && Math.random() < prof.blunder) {
      return moves[Math.floor(Math.random() * moves.length)];
    }

    const base = belief(state, side);
    let best = null;
    let bestScore = -Infinity;

    for (const mv of moves) {
      const s = scoreMove(state, side, mv.from, mv.to, base, level, doctrine);
      if (s > bestScore) { bestScore = s; best = mv; }
    }
    return best;
  }

  /* ── 배치 ─────────────────────────────────────────────────────────────
     깃발은 후방 가장자리, 폭탄은 깃발 인접, 공병은 폭탄 근처,
     정찰병은 전방 열, 첩보는 후방, 나머지로 빈칸 채우기.
     backLimit이 꺼져 있으면 폭탄을 후방열에 몰지 않고 진영 4열에 분산한다
     (제한이 없는데 매번 후방에만 두면 상대에게 위치를 읽히므로).        */
  function chooseDeployment(side, rng, backLimit) {
    const limit = backLimit !== false;
    const rand = rng || Math.random;
    const back = R.backRows(side);
    const backCells = R.shuffle(R.cellsOfRows(back), rand);
    const frontRows = R.homeRows(side).filter(r => back.indexOf(r) < 0);
    const frontCells = R.shuffle(R.cellsOfRows(frontRows), rand);
    const forwardRow = side === 'A' ? frontRows[0] : frontRows[frontRows.length - 1];
    /* 제한 없음 모드에서 폭탄을 뿌릴 수 있는 후보 칸 */
    const bombZone = limit ? backCells : R.shuffle(R.cellsOfRows(R.homeRows(side)), rand);

    const pieces = R.makePieces(side);
    const flag = pieces.find(p => p.kind === 'flag');
    const bombs = R.shuffle(pieces.filter(p => p.kind === 'bomb'), rand);
    const miners = R.shuffle(pieces.filter(p => p.rank === 3), rand);
    const scouts = R.shuffle(pieces.filter(p => p.rank === 2), rand);
    const spies = R.shuffle(pieces.filter(p => p.rank === 1), rand);

    const out = [];
    const taken = new Set();
    const put = (piece, idx) => {
      if (idx === undefined || idx === null || idx === false) return false;
      out.push({ idx: idx, piece: piece });
      taken.add(idx);
      return true;
    };
    const freeFrom = cells => cells.filter(i => !taken.has(i));
    const anywhere = () => freeFrom(backCells.concat(frontCells));

    /* 1) 깃발: 후방열 가장자리.
       제한 없음 모드에서는 규칙상 어디든 가능하지만, 가장 노출된 전방 열만
       제외한 나머지 3열에서 고른다(위치 예측 가능성을 낮추면서 즉시 노출은 피함). */
    let flagCell;
    if (limit) {
      const corners = freeFrom(backCells).filter(i => {
        const c = R.colOf(i);
        return c <= 1 || c >= 8;
      });
      flagCell = (corners.length ? corners : freeFrom(backCells))[0];
    } else {
      const rearRows = R.homeRows(side).filter(r => r !== forwardRow);
      const rear = R.cellsOfRows(rearRows).filter(i => !taken.has(i));
      const pool = rear.length ? rear : anywhere();
      flagCell = pool[Math.floor(rand() * pool.length)];
    }
    put(flag, flagCell);

    /* 2) 폭탄: 직전에 놓은 기물 옆으로 이어 붙인다.
       제한 없음 모드에서는 bombZone(진영 4열 전체)에 분산한다. */
    let anchor = flagCell;
    for (const b of bombs) {
      let cell = freeFrom(bombZone).find(i => isAdjacent(i, anchor));
      if (cell === undefined) cell = freeFrom(bombZone)[0];
      if (cell === undefined) cell = anywhere()[0];
      if (!put(b, cell)) break;
      anchor = cell;
    }

    /* 3) 공병: 폭탄 인접 (해체 임무) */
    const bombCells = out.filter(o => o.piece.kind === 'bomb').map(o => o.idx);
    for (const m of miners) {
      const near = anywhere().filter(i => bombCells.some(b => isAdjacent(b, i)));
      put(m, near.length ? near[Math.floor(rand() * near.length)] : anywhere()[0]);
    }

    /* 4) 정찰병: 전방 열 */
    const forwardCells = R.cellsOfRows([forwardRow]);
    for (const s of scouts) {
      const pool = freeFrom(forwardCells);
      put(s, pool.length ? pool[Math.floor(rand() * pool.length)] : anywhere()[0]);
    }

    /* 5) 첩보: 후방 */
    for (const s of spies) {
      const pool = freeFrom(backCells);
      put(s, pool.length ? pool[Math.floor(rand() * pool.length)] : anywhere()[0]);
    }

    /* 6) 남은 기물로 빈칸 채우기 */
    const placed = new Set(out.map(o => o.piece.id));
    const rest = R.shuffle(pieces.filter(p => !placed.has(p.id)), rand);
    for (const p of rest) {
      const cell = anywhere()[0];
      if (cell === undefined) break;
      put(p, cell);
    }
    return out;
  }

  function placeDeployment(state, side, rng) {
    for (let i = 0; i < state.board.length; i++) {
      const p = state.board[i];
      if (p && p.owner === side) state.board[i] = null;
    }
    for (const item of chooseDeployment(side, rng, state.backLimit)) {
      if (item.idx === undefined) continue;
      state.board[item.idx] = item.piece;
    }
    return state;
  }

  SG.AI = {
    VALUE: VALUE,
    PROFILES: PROFILES,
    profileOf: profileOf,
    valueOf: valueOf,
    belief: belief,
    localBelief: localBelief,
    applyIntel: applyIntel,
    expectClash: expectClash,
    knownClash: knownClash,
    exposureRisk: exposureRisk,
    DOCTRINE: DOCTRINE,
    LEVELS: LEVELS,
    doctrineOf: doctrineOf,
    scoreMove: scoreMove,
    candidateMoves: candidateMoves,
    chooseMove: chooseMove,
    chooseDeployment: chooseDeployment,
    placeDeployment: placeDeployment
  };
})(typeof window !== 'undefined' ? window : globalThis);
