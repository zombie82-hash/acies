/* =========================================================================
   Stratego FIELD PROTOCOL — 규칙 자체검증
   브라우저에서 실행되는 결정적 테스트 모음. 규칙 엔진(Rules)과 AI의
   정보 윤리를 함께 검증한다. 결과는 SG.SelfTest.run() 이 반환한다.
   ========================================================================= */
(function (global) {
  'use strict';

  const SG = global.SG || (global.SG = {});
  const R = SG.Rules;
  const AI = SG.AI;

  /* ── 아주 작은 테스트 하네스 ───────────────────────────────────────── */
  function suite() {
    const results = [];
    let current = null;

    const it = (name, fn) => {
      const item = { name: name, group: current, ok: true, error: '' };
      try {
        fn();
      } catch (err) {
        item.ok = false;
        item.error = err && err.message ? err.message : String(err);
      }
      results.push(item);
    };

    const group = (name, fn) => { current = name; fn(); current = null; };

    return { it: it, group: group, results: results };
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || '단언 실패');
  }
  function eq(actual, expected, msg) {
    if (actual !== expected) {
      throw new Error((msg || '값 불일치') + ' — 기대 ' + expected + ' / 실제 ' + actual);
    }
  }
  function deepEq(a, b, msg) {
    const sa = JSON.stringify(a), sb = JSON.stringify(b);
    if (sa !== sb) throw new Error((msg || '구조 불일치') + ' — 기대 ' + sb + ' / 실제 ' + sa);
  }

  /* ── 고정 난수로 결정적인 게임 상태 만들기 ─────────────────────────── */
  function seededState(mode, humanSide) {
    const st = R.newState({ mode: mode || 'hotseat', humanSide: humanSide || 'A' });
    const rng = R.rngFrom(20261114);
    R.placeDeployment(st, 'A', rng);
    R.placeDeployment(st, 'B', rng);
    return st;
  }

  function startPlay(st) {
    st.phase = 'play';
    st.turn = 'A';
    st.confirmed = { A: true, B: true };
    return st;
  }

  /* 빈 판에 특정 기물만 배치 */
  function bareState() {
    const st = R.newState({});
    st.phase = 'play';
    st.turn = 'A';
    st.confirmed = { A: true, B: true };
    return st;
  }

  function piece(owner, kind, rank) {
    return {
      id: owner + '-' + kind + '-' + (rank === null ? 'x' : rank) + '-' + Math.random().toString(36).slice(2, 7),
      owner: owner, kind: kind, rank: rank,
      name: kind === 'rank' ? R.rankName(rank) : (kind === 'bomb' ? '폭탄' : '깃발'),
      known: false, swing: null
    };
  }

  function put(st, idx, p) { st.board[idx] = p; return p; }

  /* Math.random 고정 (AI 잡음의 결정화) */
  function withFixedRandom(seed, fn) {
    const orig = Math.random;
    let s = seed >>> 0;
    Math.random = function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    try { return fn(); } finally { Math.random = orig; }
  }

  /* ── 테스트 정의 ───────────────────────────────────────────────────── */
  function run() {
    const t = suite();

    /* ═════ 1. 배치 규칙 ═════ */
    t.group('배치', () => {
      t.it('양측 40기물 · 합계 80기물', () => {
        const st = seededState();
        const a = R.mine(st, 'A'), b = R.mine(st, 'B');
        eq(a.length, 40, 'A 기물 수');
        eq(b.length, 40, 'B 기물 수');
      });

      t.it('A는 6~9행, B는 0~3행에만 배치', () => {
        const st = seededState();
        for (let i = 0; i < 100; i++) {
          const p = st.board[i];
          if (!p) continue;
          const r = R.rowOf(i);
          if (p.owner === 'A') assert(r >= 6, 'A 기물이 ' + r + '행에 있음');
          else assert(r <= 3, 'B 기물이 ' + r + '행에 있음');
        }
      });

      t.it('폭탄·깃발은 후방 2열에만 배치', () => {
        for (let seed = 1; seed <= 12; seed++) {
          const st = R.newState({});
          const rng = R.rngFrom(seed * 7919);
          R.placeDeployment(st, 'A', rng);
          R.placeDeployment(st, 'B', rng);
          for (let i = 0; i < 100; i++) {
            const p = st.board[i];
            if (!p || p.kind === 'rank') continue;
            const back = R.backRows(p.owner);
            assert(back.indexOf(R.rowOf(i)) >= 0,
              'seed ' + seed + ' — ' + p.owner + ' ' + p.name + '이 후방열 밖(' + R.sq(i) + ')');
          }
        }
      });

      t.it('기물 구성이 편성표와 일치', () => {
        const st = seededState();
        for (const owner of ['A', 'B']) {
          for (const row of R.ROSTER) {
            const n = R.mine(st, owner).filter(p =>
              p.kind === row.kind && (row.kind !== 'rank' || p.rank === row.rank)).length;
            eq(n, row.count, owner + ' ' + row.name + ' 수');
          }
        }
      });

      t.it('AI 배치도 후방 제약과 편성 수를 지킨다', () => {
        for (let seed = 3; seed <= 9; seed++) {
          const st = R.newState({});
          AI.placeDeployment(st, 'B', R.rngFrom(seed * 104729));
          const bor = R.mine(st, 'B');
          eq(bor.length, 40, 'AI 기물 수');
          for (let i = 0; i < 100; i++) {
            const p = st.board[i];
            if (!p || p.owner !== 'B' || p.kind === 'rank') continue;
            assert(R.backRows('B').indexOf(R.rowOf(i)) >= 0, 'AI 폭탄·깃발이 후방열 밖');
          }
          const flag = bor.filter(p => p.kind === 'flag');
          eq(flag.length, 1, 'AI 깃발 수');
        }
      });
    });

    /* ═════ 1b. 변형 규칙 — 후방 2열 제한 토글 ═════ */
    t.group('후방 제한 옵션', () => {
      t.it('기본값은 제한 켜짐', () => {
        const st = R.newState({});
        eq(st.backLimit, true, '기본 backLimit');
      });

      t.it('제한 꺼짐 — 폭탄·깃발이 진영 4열 어디든 놓인다', () => {
        let sawFront = false;
        for (let seed = 1; seed <= 20; seed++) {
          const st = R.newState({ backLimit: false });
          const rng = R.rngFrom(seed * 6151);
          R.placeDeployment(st, 'A', rng);
          R.placeDeployment(st, 'B', rng);

          for (let i = 0; i < 100; i++) {
            const p = st.board[i];
            if (!p || p.kind === 'rank') continue;
            /* 폭탄·깃발도 진영 안이면 어디든 허용 */
            const inHome = R.homeRows(p.owner).indexOf(R.rowOf(i)) >= 0;
            assert(inHome, 'seed ' + seed + ' — 진영 밖 배치(' + R.sq(i) + ')');
            if (R.backRows(p.owner).indexOf(R.rowOf(i)) < 0) sawFront = true;
          }

          /* 편성 수는 그대로여야 한다 */
          eq(R.mine(st, 'A').length, 40, '제한 꺼짐 A 기물 수');
          eq(R.mine(st, 'B').length, 40, '제한 꺼짐 B 기물 수');
        }
        assert(sawFront, '20회 배치에서 후방열 밖 폭탄·깃발이 한 번도 나오지 않음');
      });

      t.it('제한 꺼짐 — 폭탄을 전방 열로 교환할 수 있다', () => {
        const st = R.newState({ backLimit: false });
        st.phase = 'setup';
        st.turn = 'A';
        const bomb = put(st, 94, piece('A', 'bomb', null));   // 후방열
        const scout = put(st, 64, piece('A', 'rank', 2));     // 6행(전방)

        const res = R.swapPieces(st, 'A', 94, 64);
        assert(res.ok, '제한 꺼짐인데 교환이 거부됨: ' + res.msg);
        eq(st.board[64], bomb, '폭탄이 전방으로 이동하지 않음');
        eq(st.board[94], scout, '정찰병이 후방으로 이동하지 않음');
      });

      t.it('제한 켜짐 — 폭탄을 전방 열로 교환하면 거부', () => {
        const st = R.newState({ backLimit: true });
        st.phase = 'setup';
        st.turn = 'A';
        put(st, 94, piece('A', 'bomb', null));
        put(st, 64, piece('A', 'rank', 2));

        const res = R.swapPieces(st, 'A', 94, 64);
        eq(res.ok, false, '제한 켜짐인데 교환이 허용됨');
      });

      t.it('제한 켜짐 — 후방열 안 교환은 허용', () => {
        const st = R.newState({ backLimit: true });
        st.phase = 'setup';
        st.turn = 'A';
        put(st, 94, piece('A', 'bomb', null));
        put(st, 93, piece('A', 'flag', null));
        const res = R.swapPieces(st, 'A', 94, 93);
        assert(res.ok, '후방열 안 교환이 거부됨: ' + res.msg);
      });

      t.it('저장·복원에서 옵션이 유지된다', () => {
        for (const value of [true, false]) {
          const st = R.newState({ backLimit: value });
          startPlay(st);
          const back = R.load(JSON.parse(JSON.stringify(R.save(st))));
          assert(back, '복원 실패');
          eq(back.backLimit, value, 'backLimit=' + value + ' 복원 불일치');
        }
      });
    });

    /* ═════ 2. 이동 규칙 ═════ */
    t.group('이동', () => {
      t.it('일반 기물은 직선 1칸만 이동', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 5));           // E2
        const targets = R.legalTargets(st, 74).sort((x, y) => x - y);
        deepEq(targets, [64, 84, 73, 75].sort((x, y) => x - y), 'E2 인접 4칸');
      });

      t.it('정찰병은 직선 다칸 이동', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 2));           // A 정찰병 E2
        const targets = R.legalTargets(st, 74);
        assert(targets.indexOf(70) >= 0, 'E6까지 이동 불가');
        assert(targets.indexOf(44) >= 0, 'E10까지 이동 불가');
        eq(targets.filter(i => R.colOf(i) === 4).length, 9, 'E파일 이동 칸 수');
      });

      t.it('호수는 진입·통과 불가', () => {
        const st = bareState();
        put(st, 44, piece('A', 'rank', 2));           // E7 (호수 바로 위 방향)
        const targets = R.legalTargets(st, 44);
        for (const lake of R.LAKES) {
          assert(targets.indexOf(lake) < 0, '호수 ' + R.sq(lake) + ' 진입 가능');
        }
        /* E7에서 위로 올라가면 E8·E9·E10 (호수는 3~6행) */
        assert(targets.indexOf(34) >= 0, 'E8 이동 불가');
      });

      t.it('정찰병도 호수를 넘어갈 수 없다', () => {
        /* 호수는 4~5행의 C·D·G·H 파일(8칸)에 있다. D 파일(3열)로 검사한다. */
        const st = bareState();
        put(st, 93, piece('A', 'rank', 2));           // D1 정찰병
        const targets = R.legalTargets(st, 93);
        assert(targets.indexOf(63) >= 0, 'D4까지는 가야 함');
        assert(targets.indexOf(53) < 0, '호수(D5)에 진입 가능');
        assert(targets.indexOf(43) < 0, '호수를 통과해 D6에 도달함');
      });

      t.it('아군 기물을 뛰어넘을 수 없다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 2));
        put(st, 84, piece('A', 'rank', 2));
        const targets = R.legalTargets(st, 94);
        assert(targets.indexOf(84) < 0, '아군 칸 진입 가능');
        assert(targets.indexOf(74) < 0, '아군을 통과함');
      });

      t.it('적 기물 앞에서 정지 (통과 불가)', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 2));
        put(st, 74, piece('B', 'rank', 5));
        const targets = R.legalTargets(st, 94);
        assert(targets.indexOf(74) >= 0, '적 기물 공격 불가');
        assert(targets.indexOf(64) < 0, '적 기물을 통과함');
      });

      t.it('폭탄·깃발은 이동 불가', () => {
        const st = bareState();
        put(st, 74, piece('A', 'bomb', null));
        put(st, 75, piece('A', 'flag', null));
        eq(R.legalTargets(st, 74).length, 0, '폭탄 이동');
        eq(R.legalTargets(st, 75).length, 0, '깃발 이동');
      });

      t.it('같은 두 칸 왕복 3회 후에는 다시 갈 수 없다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        put(st, 4, piece('B', 'rank', 5));            // 상대 수도 남겨 둔다(대국 유지)
        eq(R.legalTargets(st, 94).indexOf(93) >= 0, true, '1회차 이동 가능');
        for (let k = 0; k < 3; k++) {
          st.turn = 'A';
          assert(R.applyMove(st, 94, 93).ok, '왕복 ' + (k + 1) + '회 실패');
          st.turn = 'A';
          assert(R.applyMove(st, 93, 94).ok, '복귀 ' + (k + 1) + '회 실패');
        }
        eq(R.legalTargets(st, 94).indexOf(93), -1, '3회 초과 후에도 이동 가능');
        assert(R.legalTargets(st, 94).indexOf(84) >= 0, '다른 방향 이동까지 막힘');
        eq(st.board[94].swing.n, 6, '같은 구간 통과 계수');
      });
    });

    /* ═════ 3. 전투 판정 ═════ */
    t.group('전투', () => {
      const cases = [
        /* att 종류/계급, def 종류/계급, 기대 승자, 코드 */
        ['rank', 10, 'rank', 9, 'att', 'rank', '원수가 대장을 이긴다'],
        ['rank', 8, 'rank', 9, 'def', 'rank', '낮은 계급은 진다'],
        ['rank', 7, 'rank', 7, 'both', 'rank', '동급은 양측 제거'],
        ['rank', 1, 'rank', 10, 'att', 'spy', '첩보가 원수를 암살'],
        ['rank', 10, 'rank', 1, 'att', 'rank', '원수가 첩보를 이긴다'],
        ['rank', 3, 'bomb', null, 'att', 'defuse', '공병이 폭탄을 해체'],
        ['rank', 9, 'bomb', null, 'def', 'bomb', '폭탄은 그 외를 제거'],
        ['rank', 10, 'bomb', null, 'def', 'bomb', '원수도 폭탄에 진다'],
        ['rank', 2, 'flag', null, 'att', 'flag', '깃발 점령'],
        ['rank', 1, 'flag', null, 'att', 'flag', '첩보도 깃발 점령']
      ];

      for (const c of cases) {
        t.it(c[6], () => {
          const res = R.resolveCombat(
            { kind: c[0], rank: c[1] }, { kind: c[2], rank: c[3] }
          );
          eq(res.winner, c[4], '승자');
          eq(res.code, c[5], '판정 사유');
        });
      }

      t.it('첩보는 수비 시 원수를 이기지 못한다', () => {
        /* 수비 첩보 vs 공격 원수 → 일반 계급 비교로 원수 승 */
        const res = R.resolveCombat({ kind: 'rank', rank: 10 }, { kind: 'rank', rank: 1 });
        eq(res.winner, 'att', '원수 승');
      });

      t.it('전투 결과가 판에 반영된다 (공격 승리)', () => {
        const st = bareState();
        const att = put(st, 74, piece('A', 'rank', 9));
        const def = put(st, 73, piece('B', 'rank', 5));
        const res = R.applyMove(st, 74, 73);
        assert(res.ok, '이동 실패');
        eq(st.board[73], att, '공격자가 목적지에 없음');
        eq(st.board[74], null, '출발 칸이 비워지지 않음');
        eq(st.losses.B.length, 1, 'B 손실 기록');
        eq(st.losses.B[0], def, '손실 기물 불일치');
        eq(def.known, true, '제거된 수비 기물 정체 미공개');
        eq(att.known, false, '생존한 공격자의 정체가 공개됨 (정보 과다 노출)');
      });

      t.it('전투 결과가 판에 반영된다 (수비 승리)', () => {
        const st = bareState();
        const att = put(st, 74, piece('A', 'rank', 4));
        const def = put(st, 73, piece('B', 'rank', 8));
        const res = R.applyMove(st, 74, 73);
        assert(res.ok, '이동 실패');
        eq(st.board[74], null, '공격자 제거 실패');
        eq(st.board[73], def, '수비자 유지 실패');
        eq(st.losses.A.length, 1, 'A 손실 기록');
        eq(att.known, true, '제거된 공격자 정체 미공개');
        eq(def.known, false, '생존한 수비자의 정체가 공개됨 (정보 과다 노출)');
      });

      t.it('동급 충돌은 양측 제거', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 6));
        put(st, 73, piece('B', 'rank', 6));
        R.applyMove(st, 74, 73);
        eq(st.board[73], null, '목적지 비어야 함');
        eq(st.board[74], null, '출발지 비어야 함');
        eq(st.losses.A.length, 1, 'A 손실');
        eq(st.losses.B.length, 1, 'B 손실');
      });

      t.it('깃발 점령 즉시 종료', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 5));
        put(st, 73, piece('B', 'flag', null));
        put(st, 0, piece('B', 'rank', 5));
        const res = R.applyMove(st, 74, 73);
        assert(res.ok, '이동 실패');
        eq(st.phase, 'over', '종료되지 않음');
        eq(st.winner, 'A', '승자');
        eq(st.winReason, '깃발 점령', '사유');
      });
    });

    /* ═════ 4. 정보 은닉 ═════ */
    t.group('정보 은닉', () => {
      t.it('상대 기물은 초기에 비공개', () => {
        const st = seededState();
        for (const p of R.mine(st, 'B')) {
          eq(R.isVisible(st, p, 'A', false), false, 'B 기물이 A에게 노출됨');
          eq(R.isVisible(st, p, 'B', false), true, '자기 기물이 안 보임');
        }
      });

      t.it('전투에 참여한 기물만 정체 공개 (제거된 쪽)', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 9));
        const def = put(st, 73, piece('B', 'rank', 4));
        const bystander = put(st, 0, piece('B', 'rank', 7));
        R.applyMove(st, 74, 73);
        eq(def.known, true, '제거된 수비 기물 미공개');
        eq(bystander.known, false, '무관 기물이 공개됨');
      });

      t.it('살아남은 기물은 정체가 공개되지 않는다 (격퇴 성공)', () => {
        /* 상대가 온 프로브를 수비측이 격퇴한 경우.
           제거된 공격자는 공개되지만, 살아남은 아군 수비 기물의 계급은 은폐 유지. */
        const st = bareState();
        const att = put(st, 74, piece('A', 'rank', 2));
        const def = put(st, 73, piece('B', 'rank', 10));
        put(st, 4, piece('B', 'rank', 5));
        R.applyMove(st, 74, 73);

        eq(att.known, true, '제거된 공격자 미공개');
        eq(def.known, false, '생존한 수비 기물(원수)의 계급이 노출됨');

        /* 은폐 기물은 화면에서도 정체 없이 그려져야 한다 */
        eq(R.isVisible(st, def, 'A', false), false, '공격자 시점에 수비 기물이 보임');
        eq(R.isVisible(st, def, 'B', false), true, '자기 기물이 안 보임');
      });

      t.it('조용한 이동은 상대에게 정체를 숨긴다', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 4));               // 하사 — 미노출
        put(st, 4, piece('B', 'rank', 5));                // 상대 수도 남겨 둔다(대국 유지)
        R.applyMove(st, 74, 64);                          // 빈 칸으로 이동

        const entry = st.log[st.log.length - 1];
        eq(entry.type, 'move', '기록 종류');

        const toOpponent = R.logText(entry, 'B');
        const toSelf = R.logText(entry, 'A');

        assert(toOpponent.indexOf('하사') < 0,
          '상대 시점 기록에 정체 노출: ' + toOpponent);
        assert(toOpponent.indexOf('적 병력') >= 0,
          '상대 시점에 익명 표기 없음: ' + toOpponent);
        assert(toOpponent.indexOf(R.sq(64)) >= 0, '상대도 위치 변화는 알아야 함');
        assert(toSelf.indexOf('하사') >= 0, '자기 시점에는 정체가 보여야 함');
      });

      t.it('전투는 제거된 기물의 계급을 양측에 공개한다', () => {
        /* 교전으로 판을 떠난 기물은 전과에 남으므로 양측이 정체를 안다. */
        const st = bareState();
        put(st, 74, piece('A', 'rank', 4));
        put(st, 73, piece('B', 'rank', 9));
        R.applyMove(st, 74, 73);

        const entry = st.log[st.log.length - 1];
        eq(entry.type, 'clash', '기록 종류');

        for (const view of ['A', 'B']) {
          const text = R.logText(entry, view);
          assert(text.indexOf('하사') >= 0, view + ' 시점에 제거된 공격자 계급 누락: ' + text);
        }
      });

      t.it('격퇴된 공격의 기록에 생존 수비 기물의 계급이 남지 않는다', () => {
        /* 수비측(B)이 격퇴에 성공. 제거된 A의 계급만 공개되고,
           생존한 B의 계급은 **공격자 시점**에서 익명화되어야 한다.
           (수비측 자신의 시점에서 자기 기물 이름이 보이는 것은 정상이며,
             그것은 자기 정보이지 상대에게 새는 정보가 아니다.) */
        const st = bareState();
        put(st, 74, piece('A', 'rank', 2));      // 정찰병(제거됨)
        put(st, 73, piece('B', 'rank', 9));      // 대장(생존)
        put(st, 4, piece('B', 'rank', 5));
        R.applyMove(st, 74, 73);

        const entry = st.log[st.log.length - 1];
        eq(entry.type, 'clash', '기록 종류');

        /* 공격자 시점 — 생존 수비 기물의 계급이 보이면 정보 누출 */
        const toAttacker = R.logText(entry, 'A');
        assert(toAttacker.indexOf('대장') < 0,
          '공격자 시점에 생존 수비 기물의 계급 노출: ' + toAttacker);
        assert(toAttacker.indexOf('적 병력') >= 0,
          '공격자 시점에 익명 표기 없음: ' + toAttacker);
        assert(toAttacker.indexOf('격퇴') >= 0,
          '격퇴 표기 없음: ' + toAttacker);

        /* 제거된 공격자(정찰병)의 계급은 양측이 알아야 한다 */
        assert(toAttacker.indexOf('정찰병') >= 0,
          '자기 손실 기물의 계급이 기록에서 사라짐: ' + toAttacker);
        assert(R.logText(entry, 'B').indexOf('정찰병') >= 0,
          '상대 손실 기물의 계급이 기록에서 사라짐: ' + R.logText(entry, 'B'));

        /* 수비측 자신의 시점에는 자기 기물 이름이 보여야 한다 */
        assert(R.logText(entry, 'B').indexOf('대장') >= 0,
          '자기 기물 이름이 자기 시점에서 사라짐: ' + R.logText(entry, 'B'));
      });

      t.it('이미 노출된 기물의 이동은 상대에게도 실명으로 기록', () => {
        const st = bareState();
        const att = put(st, 74, piece('A', 'rank', 4));
        att.known = true;                                  // 전투로 이미 공개된 상태
        put(st, 4, piece('B', 'rank', 5));                 // 상대 수도 남겨 둔다(대국 유지)
        R.applyMove(st, 74, 64);

        const entry = st.log[st.log.length - 1];
        eq(entry.type, 'move', '기록 종류');
        const toOpponent = R.logText(entry, 'B');
        assert(toOpponent.indexOf('하사') >= 0,
          '공개된 기물인데 익명 처리: ' + toOpponent);
      });
    });

    /* ═════ 5. 구간 정보 (C안) ═════ */
    t.group('구간 정보 (C안)', () => {
      t.it('격퇴하면 공격자 계급 기반 하한 정보가 붙는다', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 2));            // 정찰병
        const def = put(st, 73, piece('B', 'rank', 6)); // 대위
        put(st, 4, piece('B', 'rank', 5));             // 상대 수도 남겨 둔다
        R.applyMove(st, 74, 73);

        assert(!!def.intel, '하한 정보가 없음');
        eq(def.intel.minRank, 3, '하한 (공격자 2 + 1)');
        eq(def.intel.maybeBomb, true, '폭탄 가능성 유지');
        eq(def.known, false, '생존 기물의 정체가 공개됨');
      });

      t.it('공병의 공격을 격퇴하면 폭탄 가능성이 배제된다', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 3));            // 공병
        const def = put(st, 73, piece('B', 'rank', 5));
        put(st, 4, piece('B', 'rank', 5));
        R.applyMove(st, 74, 73);

        eq(def.intel.minRank, 4, '하한 (공병 3 + 1)');
        eq(def.intel.maybeBomb, false, '공병을 격퇴했는데 폭탄 가능성이 남음');
        eq(R.intelLabel(def.intel), '>3', '배지 문구');
      });

      t.it('격퇴가 반복되면 하한이 누적된다', () => {
        const st = bareState();
        const def = put(st, 73, piece('B', 'rank', 9));
        put(st, 4, piece('B', 'rank', 5));

        put(st, 74, piece('A', 'rank', 2));
        R.applyMove(st, 74, 73);
        eq(def.intel.minRank, 3, '1차 하한');

        put(st, 74, piece('A', 'rank', 7));
        st.turn = 'A';
        R.applyMove(st, 74, 73);
        eq(def.intel.minRank, 8, '2차 하한 누적 (7 + 1)');
      });

      t.it('원수를 격퇴하면 폭탄으로 확정된다', () => {
        /* 어떤 계급도 원수(10)를 격퇴할 수 없으므로 폭탄만 남는다.
           이는 숨은 정보를 읽은 것이 아니라 전투 결과에서 연역한 결론이다. */
        const st = bareState();
        put(st, 74, piece('A', 'rank', 10));
        const def = put(st, 73, piece('B', 'bomb', null));
        put(st, 4, piece('B', 'rank', 5));
        R.applyMove(st, 74, 73);

        eq(def.intel.minRank, 11, '하한이 10을 초과해야 함');
        eq(R.intelLabel(def.intel), '폭탄', '폭탄 확정 배지');
      });

      t.it('저장·복원 후 하한 정보가 유지된다', () => {
        const st = bareState();
        put(st, 74, piece('A', 'rank', 2));
        const def = put(st, 73, piece('B', 'rank', 6));
        put(st, 4, piece('B', 'rank', 5));
        R.applyMove(st, 74, 73);

        const back = R.load(R.save(st));
        assert(!!back, '복원 실패');
        assert(!!back.board[73].intel, '복원 후 하한 정보 유실');
        eq(back.board[73].intel.minRank, 3, '복원된 하한');
        eq(back.board[73].intel.maybeBomb, true, '복원된 폭탄 가능성');
        eq(back.board[73].known, false, '복원 후 정체가 노출됨');
      });

      t.it('하한 정보가 없는 기존 저장 데이터도 정상 복원된다', () => {
        const st = bareState();
        put(st, 73, piece('B', 'rank', 6));
        const raw = R.save(st);
        delete raw.board[73].intel;                    // C안 이전 스키마
        const back = R.load(raw);
        assert(!!back, '하한 필드가 없다고 복원이 거부됨');
        eq(back.board[73].intel, undefined, '없는 필드가 임의로 생성됨');
        eq(back.board[73].rank, 6, '기물 정보 손상');

        /* 구 스키마 저장본은 왕복 후에도 원본과 완전히 동일해야 한다 */
        deepEq(R.save(back), raw, '구 스키마 왕복 불일치');
      });

      t.it('AI는 하한 정보로 개연수 분포를 좁힌다', () => {
        const st = bareState();
        st.backLimit = true;
        /* B의 후방열은 0~1행이다. 폭탄·깃발 후보가 실제로 존재하는 칸에
           두어야 하한 필터의 효과를 검증할 수 있다(13 = D9, 1행). */
        const target = put(st, 13, piece('B', 'rank', 6));
        target.intel = { minRank: 8, maybeBomb: true };

        const lb = AI.localBelief(st, 'A', 13);
        assert(lb.total > 0, '후보가 전멸함');
        for (const item of lb.list) {
          if (item.kind === 'flag') {
            throw new Error('격퇴당한 기물이 깃발 후보로 남음');
          }
          if (item.kind === 'rank' && item.rank < 8) {
            throw new Error('하한 미만 계급이 후보로 남음: ' + item.rank);
          }
        }
        assert(lb.list.some(i => i.kind === 'bomb'), '폭탄 후보가 사라짐');
      });

      t.it('공병 격퇴 정보는 AI의 폭탄 후보를 배제한다', () => {
        const st = bareState();
        st.backLimit = true;
        const target = put(st, 13, piece('B', 'rank', 6));
        target.intel = { minRank: 4, maybeBomb: false };

        const lb = AI.localBelief(st, 'A', 13);
        assert(lb.total > 0, '후보가 전멸함');
        assert(!lb.list.some(i => i.kind === 'bomb'),
          '공병을 격퇴했는데 폭탄 후보가 남음');
        assert(!lb.list.some(i => i.kind === 'flag'), '깃발 후보가 남음');
      });
    });

    /* ═════ 6. AI 정보 윤리 ═════ */
    t.group('AI 정보 윤리', () => {
      t.it('belief는 전사자와 노출된 기물만 차감한다', () => {
        const st = seededState();
        let total = AI.belief(st, 'A').total;
        eq(total, 40, '초기 미확인 수');
        /* B 기물 하나를 전사 처리 */
        const victim = R.mine(st, 'B')[0];
        const idx = st.board.indexOf(victim);
        st.board[idx] = null;
        st.losses.B.push(victim);
        total = AI.belief(st, 'A').total;
        eq(total, 39, '전사자 반영 실패');
      });

      t.it('AI는 상대 숨은 계급 배치를 읽지 않는다', () => {
        /* 같은 판에서 상대(A)의 숨은 계급만 서로 맞바꾼 두 상태를 만든다.
           계급의 다중집합은 같으므로 공개 정보는 완전히 동일하다.
           같은 난수 시퀀스에서 AI(B)의 선택은 반드시 같아야 한다. */
        const build = swap => {
          const st = seededState('ai', 'A');
          st.turn = 'B';
          const byRank = new Map();
          for (let i = 0; i < 100; i++) {
            const p = st.board[i];
            if (!p || p.owner !== 'A' || p.kind !== 'rank') continue;
            p.known = false;
            if (!byRank.has(p.rank)) byRank.set(p.rank, []);
            byRank.get(p.rank).push(i);
          }
          if (swap) {
            /* 서로 다른 계급 4쌍의 위치를 순환 치환한다 */
            const ranks = [...byRank.keys()].sort((a, b) => b - a).slice(0, 4);
            assert(ranks.length === 4, '서로 다른 계급 4종을 확보하지 못함');
            const cells4 = ranks.map(r => byRank.get(r)[0]);
            const assigned = ranks.slice(1).concat([ranks[0]]);
            cells4.forEach((idx, k) => {
              st.board[idx].rank = assigned[k];
              st.board[idx].name = R.rankName(assigned[k]);
            });
          }
          return st;
        };

        const s1 = build(false);
        const s2 = build(true);

        const ranks = st => st.board
          .map((p, i) => (p && p.owner === 'A' && p.kind === 'rank') ? i + ':' + p.rank : '')
          .filter(Boolean).join(',');
        assert(ranks(s1) !== ranks(s2), '테스트 상태의 숨은 정보가 실제로 다르지 않음');

        const m1 = withFixedRandom(777, () => AI.chooseMove(s1, 'B', 'veteran'));
        const m2 = withFixedRandom(777, () => AI.chooseMove(s2, 'B', 'veteran'));
        deepEq(m1, m2, 'AI가 상대의 숨은 계급에 따라 다른 수를 선택함 (정보 누출)');
      });

      t.it('AI는 공개된 정체에는 실제로 반응한다', () => {
        /* B 하사(4)가 A 원수(10)를 공격할 때의 점수를 비교한다.
           미확인상대는 깃발·폭탄 가능성을 포함하므로 기대값이 높지만,
           원수로 공개되면 확정 패배이므로 점수가 급감해야 한다. */
        const build = reveal => {
          const st = bareState();
          st.mode = 'ai'; st.humanSide = 'A'; st.turn = 'B';
          put(st, 74, piece('B', 'rank', 4));    // 하사
          const target = put(st, 73, piece('A', 'rank', 10));  // 원수
          if (reveal) target.known = true;
          return st;
        };

        const hidden = build(false);
        const shown = build(true);

        const score = st => withFixedRandom(31, () =>
          AI.scoreMove(st, 'B', 74, 73, AI.belief(st, 'B'), 'standard'));

        const sHidden = score(hidden);
        const sShown = score(shown);

        assert(sShown < sHidden,
          '원수가 공개되엉는데도 공격 점수가 줄지 않음 (미공개 ' +
          sHidden.toFixed(1) + ' / 공개 ' + sShown.toFixed(1) + ')');
        assert(sShown < 0, '확정 패배 상황의 기대값이 음수가 아님: ' + sShown.toFixed(1));
      });
    });

    /* ═════ 6-1. 난이도 프로필 ═════ */
    /* 2026-11-15 실측으로 발견한 "난이도 사다리 역전"의 재발을 막는다.
       노출 위험 회피(risk)는 승률을 단조 감소시키는 유일한 축이었다.
       따라서 강한 난이도일수록 risk가 작아야 한다. 이전 구현은 반대였다
       (veteran 1.1 > cadet 0 → 숙련이 신참보다 약함). */
    t.group('난이도 프로필', () => {
      t.it('risk는 강한 난이도일수록 작다', () => {
        const c = AI.profileOf('cadet').risk;
        const s = AI.profileOf('standard').risk;
        const v = AI.profileOf('veteran').risk;
        assert(c > s, '신참 risk가 정규보다 크지 않음 (' + c + ' / ' + s + ')');
        assert(s > v, '정규 risk가 숙련보다 크지 않음 (' + s + ' / ' + v + ')');
        eq(v, 0, '최상위 난이도의 risk는 0이어야 함');
      });

      t.it('risk는 음수가 아니다 (위험 감수 가중 금지)', () => {
        ['cadet', 'standard', 'veteran'].forEach(k => {
          assert(AI.profileOf(k).risk >= 0, k + ' risk가 음수');
        });
      });

      t.it('세 난이도가 서로 다른 프로필을 쓴다', () => {
        const keys = ['cadet', 'standard', 'veteran'].map(k => {
          const p = AI.profileOf(k);
          return p.risk + '/' + p.noise;
        });
        eq(new Set(keys).size, 3, '중복 프로필 존재: ' + keys.join(' , '));
      });

      t.it('알 수 없는 난이도는 정규로 대체된다', () => {
        deepEq(AI.profileOf('nope'), AI.profileOf('standard'), 'fallback 불일치');
        deepEq(AI.profileOf(undefined), AI.profileOf('standard'), 'undefined fallback 불일치');
      });

      t.it('risk 계수가 클수록 노출이 큰 교전 수의 점수가 낮다', () => {
        /* 프로필 배선을 직접 검증한다.
           exposureRisk는 "목적지 칸의 기물"을 기준으로 주변 위협을 계산하므로,
           빈 칸으로의 조용한 이동에는 0이 반환된다. 따라서 교전 수로 검증한다.
           같은 교전 수를 세 난이도로 채점하면 risk가 클수록(약한 난이도) 점수가 낮아야 한다.
           잡음은 시드마다 부호가 갈리므로 여러 시드의 평균으로 상쇄한다. */
        const st = bareState();
        st.mode = 'ai'; st.humanSide = 'A'; st.turn = 'B';
        put(st, 74, piece('B', 'rank', 9));       // E4 대장 — 공격자
        put(st, 64, piece('A', 'rank', 8));       // E5 소령 — 교전 대상
        put(st, 63, piece('A', 'rank', 10));      // D5 원수 — 노출 위협
        put(st, 54, piece('A', 'rank', 7));       // F4
        const base = AI.belief(st, 'B');

        /* 이 교전 수에 실제로 노출 위험이 걸려 있는지 먼저 확인 */
        assert(AI.exposureRisk(st, 'B', 64, base) > 0,
          '테스트 교전 수에 노출 위험이 없음');

        const avg = level => {
          let sum = 0;
          const N = 40;
          for (let seed = 1; seed <= N; seed++) {
            sum += withFixedRandom(seed * 977, () =>
              AI.scoreMove(st, 'B', 74, 64, base, level));
          }
          return sum / N;
        };

        const sVet = avg('veteran');    // risk 0
        const sStd = avg('standard');   // risk 0.55
        const sCad = avg('cadet');      // risk 1.40

        assert(sVet > sStd,
          '숙련 > 정규 여야 하는데 ' + sVet.toFixed(2) + ' ≤ ' + sStd.toFixed(2));
        assert(sStd > sCad,
          '정규 > 신참 여야 하는데 ' + sStd.toFixed(2) + ' ≤ ' + sCad.toFixed(2));
      });
    });

    /* ═════ 6-2. 난이도 성격 (doctrine) ═════ */
    /* 성격 축을 도입하면서 **표준 난이도의 수가 바뀌지 않았음**을 고정한다.
       이 불변식이 깨지면 위의 risk 사다리 실측 근거가 무효가 된다.

       레거시 공식(성격 축 없는 원식)을 테스트 안에 독립 구현해 두고,
       balanced 계수가 항등원으로 작동하는지 비트 단위로 비교한다. */
    t.group('난이도 성격', () => {
      /* 성격 축 도입 이전의 scoreMove 와 같은 식 (테스트 전용 사본) */
      function legacyScore(st, side, from, to, base, level) {
        const prof = AI.profileOf(level);
        const att = st.board[from];
        const def = st.board[to];
        const attVal = AI.valueOf(att);
        let score = 0;

        if (def) {
          if (def.known) {
            const clash = AI.knownClash(att, def);
            score += clash.ev;
            if (def.kind === 'flag') score += 50000;
            if (att.rank === 3 && def.kind === 'bomb') score += 40;
          } else {
            score += AI.expectClash(att, AI.localBelief(st, side, to, base)).ev;
            if (att.rank === 2) score += 3;
          }
        } else {
          const advance = R.advanceOf
            ? R.advanceOf(side, from, to)
            : (R.rowOf(from) - R.rowOf(to)) * R.forwardDir(side) * -1;
          const central = 4 - Math.abs(R.colOf(to) - 4.5);
          score += advance * 2.2 + central * 0.9;
          if (attVal > 60 && advance > 0) score -= advance * 1.8;
          if (R.homeRows(R.other(side)).indexOf(R.rowOf(to)) >= 0) score += 6;
        }

        if (prof.risk > 0) {
          score -= AI.exposureRisk(st, side, to, base) * prof.risk;
        }

        const idle = st.sinceCapture || 0;
        if (idle > 0) {
          const urgency = Math.min(3, idle / 40);
          const adv = R.rowOf(from) - R.rowOf(to);
          score += Math.abs(adv) * urgency * 3.0;
          if (def) score += urgency * 14;
          if (prof.risk > 0 && idle > 60) {
            const relief = Math.min(1, (idle - 60) / 120);
            score += AI.exposureRisk(st, side, to, base) * relief * 0.8;
          }
        }

        score += (Math.random() - 0.5) * prof.noise;
        return score;
      }

      /* 교전 수와 조용한 수가 모두 있는 국면 */
      function stageWithChoices() {
        const st = bareState();
        st.mode = 'ai'; st.humanSide = 'A'; st.turn = 'B';
        put(st, 74, piece('B', 'rank', 9));     // E4 공격자(대장)
        put(st, 64, piece('A', 'rank', 8));     // E5 교전 대상(소령)
        put(st, 73, piece('B', 'rank', 2));     // D4 정찰병 — 원거리 후보
        put(st, 63, piece('A', 'rank', 10));    // D5 원수(위협)
        put(st, 84, piece('B', 'rank', 5));     // E1 후방 기물
        st.sinceCapture = 20;                   // 교전 유도 항을 살린다
        return st;
      }

      t.it('balanced 계수는 모두 정확히 1.0 이다', () => {
        const b = AI.DOCTRINE.balanced;
        assert(b, 'DOCTRINE.balanced 가 없음');
        ['trade', 'push', 'conserve', 'probe'].forEach(k => {
          eq(b[k], 1, 'balanced.' + k + ' 가 1 이 아님 (' + b[k] + ')');
        });
      });

      t.it('표준 난이도 점수는 성격 축 도입 전과 완전히 같다', () => {
        const st = stageWithChoices();
        const base = AI.belief(st, 'B');
        const moves = AI.candidateMoves(st, 'B');
        assert(moves.length > 1, '후보 수가 부족해 비교할 수 없음');

        for (let i = 0; i < moves.length; i++) {
          const mv = moves[i];
          const seed = 4242 + i * 137;
          /* 두 식에 같은 잡음이 들어가도록 같은 시드로 고정한다 */
          const a = withFixedRandom(seed, () =>
            legacyScore(st, 'B', mv.from, mv.to, base, 'standard'));
          const b = withFixedRandom(seed, () =>
            AI.scoreMove(st, 'B', mv.from, mv.to, base, 'standard'));
          eq(b, a, R.sq(mv.from) + '→' + R.sq(mv.to)
            + ' 불일치 (레거시 ' + a + ' / 현재 ' + b + ')');
        }
      });

      t.it('공격형(cadet)은 표준과 다른 점수를 낸다', () => {
        const st = stageWithChoices();
        const base = AI.belief(st, 'B');
        const moves = AI.candidateMoves(st, 'B');
        let diff = 0;
        for (let i = 0; i < moves.length; i++) {
          const mv = moves[i];
          const seed = 909 + i * 31;
          const s = withFixedRandom(seed, () =>
            AI.scoreMove(st, 'B', mv.from, mv.to, base, 'standard'));
          const c = withFixedRandom(seed, () =>
            AI.scoreMove(st, 'B', mv.from, mv.to, base, 'cadet'));
          if (s !== c) diff++;
        }
        assert(diff > 0, '공격형이 표준과 완전히 같은 점수를 냄 — 축이 죽어 있음');
      });

      t.it('치밀형(veteran)은 표준과 다른 점수를 낸다', () => {
        const st = stageWithChoices();
        const base = AI.belief(st, 'B');
        const moves = AI.candidateMoves(st, 'B');
        let diff = 0;
        for (let i = 0; i < moves.length; i++) {
          const mv = moves[i];
          const seed = 707 + i * 53;
          const s = withFixedRandom(seed, () =>
            AI.scoreMove(st, 'B', mv.from, mv.to, base, 'standard'));
          const v = withFixedRandom(seed, () =>
            AI.scoreMove(st, 'B', mv.from, mv.to, base, 'veteran'));
          if (s !== v) diff++;
        }
        assert(diff > 0, '치밀형이 표준과 완전히 같은 점수를 냄 — 축이 죽어 있음');
      });

      t.it('성격 계수는 모두 유한한 양수다', () => {
        Object.keys(AI.DOCTRINE).forEach(name => {
          const d = AI.DOCTRINE[name];
          ['trade', 'push', 'conserve', 'probe'].forEach(k => {
            assert(typeof d[k] === 'number' && isFinite(d[k]) && d[k] > 0,
              name + '.' + k + ' 가 유효하지 않음 (' + d[k] + ')');
          });
        });
      });

      t.it('성격 축은 risk 사다리를 바꾸지 않는다', () => {
        const c = AI.profileOf('cadet'), s = AI.profileOf('standard'),
              v = AI.profileOf('veteran');
        assert(c.risk > s.risk && s.risk > v.risk && v.risk === 0,
          '성격 축 도입이 risk 사다리를 훼손함 ('
          + c.risk + '/' + s.risk + '/' + v.risk + ')');
      });

      t.it('모든 난이도가 유효한 성격을 가리킨다', () => {
        ['cadet', 'standard', 'veteran'].forEach(k => {
          const p = AI.profileOf(k);
          assert(typeof p.doctrine === 'string' && AI.DOCTRINE[p.doctrine],
            k + ' 의 doctrine 이 유효하지 않음 (' + p.doctrine + ')');
        });
        deepEq(AI.doctrineOf('nope'), AI.DOCTRINE.balanced,
          '알 수 없는 난이도가 balanced 로 대체되지 않음');
      });
    });

    /* ═════ 7. 상태 직렬화 ═════ */
    t.group('상태 저장', () => {
      t.it('저장 → 복원 후 판이 동일', () => {
        const st = seededState();
        startPlay(st);
        R.applyMove(st, 94, 84);
        st.turn = 'B';
        R.applyMove(st, 4, 14);

        const snapshot = JSON.stringify(R.save(st));
        const back = R.load(JSON.parse(snapshot));
        assert(back, '복원 실패');
        deepEq(R.save(back), R.save(st), '복원 결과 불일치');
      });

      t.it('손상된 저장 데이터는 거부한다', () => {
        eq(R.load(null), null, 'null 허용');
        eq(R.load({ v: 2 }), null, 'board 누락 허용');
        eq(R.load({ v: 2, board: [], phase: 'play', turn: 'A' }), null, '길이 오류 허용');
        eq(R.load({ v: 99, board: R.emptyBoard(), phase: 'play', turn: 'A' }), null, '버전 오류 허용');
        eq(R.load({ v: 2, board: R.emptyBoard(), phase: 'zzz', turn: 'A' }), null, 'phase 오류 허용');
      });
    });

    /* ═════ 7. 종료 조건 ═════ */
    t.group('종료 조건', () => {
      t.it('다음 진영에 수가 없으면 이전 진영 승리', () => {
        const st = bareState();
        put(st, 4, piece('A', 'rank', 5));       // E10
        put(st, 13, piece('B', 'bomb', null));   // D9 — 이동 불가
        put(st, 14, piece('B', 'flag', null));
        /* A가 이동하면 B는 폭탄·깃발뿐 → A 승 */
        R.applyMove(st, 4, 5);
        eq(st.phase, 'over', '종료 안 됨');
        eq(st.winner, 'A', '승자');
        eq(st.winReason, '상대 병력 전멸', '사유');
      });

      t.it('기권 처리', () => {
        const st = bareState();
        R.forfeit(st, 'A');
        eq(st.phase, 'over', '종료 안 됨');
        eq(st.winner, 'B', '승자');
        eq(st.winReason.indexOf('기권') >= 0, true, '사유');
      });

      t.it('무작위 대국 반복 시뮬레이션에서 규칙 위반이 없다', () => {
        let seed = 424242;
        const rnd = () => {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff;
          return seed / 0x7fffffff;
        };
        let games = 0, plies = 0;

        while (games < 40) {
          const st = seededState();
          startPlay(st);
          let guard = 0;
          while (st.phase === 'play' && guard < 400) {
            const moves = [];
            for (let i = 0; i < 100; i++) {
              const p = st.board[i];
              if (!p || p.owner !== st.turn || p.kind !== 'rank') continue;
              for (const to of R.legalTargets(st, i)) moves.push([i, to]);
            }
            if (!moves.length) break;
            const mv = moves[Math.floor(rnd() * moves.length)];
            const before = st.board;
            const res = R.applyMove(st, mv[0], mv[1]);
            assert(res.ok, '합법 후보가 거부됨: ' + mv);
            /* 불변식: 호수에 기물이 없어야 한다 */
            for (const lake of R.LAKES) assert(before[lake] === null, '호수에 기물 존재');
            guard += 1;
            plies += 1;
          }
          games += 1;
        }
        assert(plies > 200, '시뮬레이션 수가 너무 적음: ' + plies);
      });
    });

    /* ═════ 8. 기물 구성 무결성 ═════ */
    t.group('편성표', () => {
      t.it('편성표 합계 40기물', () => {
        const sum = R.ROSTER.reduce((acc, r) => acc + r.count, 0);
        eq(sum, 40, '합계');
      });
      t.it('호수 8칸이 중앙에 대칭 배치', () => {
        eq(R.LAKES.size, 8, '호수 수');
        for (const lake of R.LAKES) {
          const mirror = (9 - R.rowOf(lake)) * 10 + R.colOf(lake);
          assert(R.LAKES.has(mirror), '상하 대칭 아님: ' + R.sq(lake));
          const hMirror = R.rowOf(lake) * 10 + (9 - R.colOf(lake));
          assert(R.LAKES.has(hMirror), '좌우 대칭 아님: ' + R.sq(lake));
        }
      });
    });

    /* ═════ 9. 판정 경계 — 무교전 무승부 ═════ */
    t.group('판정 경계 · 무승부', () => {
      t.it('무교전 한계 도달 시 무승부로 종료', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        put(st, 4, piece('B', 'rank', 5));            // 상대 수도 남겨 둔다(전멸 아님)
        st.sinceCapture = R.DRAW_PLIES - 1;
        const res = R.applyMove(st, 94, 84);          // 교전 없는 이동
        assert(res.ok, '이동 실패');
        eq(st.phase, 'over', '한계 도달인데 종료되지 않음');
        eq(st.winner, null, '무승부인데 승자가 기록됨');
        eq(st.draw, true, 'draw 플래그 미설정');
        assert(st.winReason.indexOf('무교전') >= 0, '사유 불일치: ' + st.winReason);
        const last = st.log[st.log.length - 1];
        eq(last.type, 'over', '종료 기록 종류');
      });

      t.it('한계 직전에는 종료되지 않는다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        put(st, 4, piece('B', 'rank', 5));
        st.sinceCapture = R.DRAW_PLIES - 2;
        R.applyMove(st, 94, 84);
        eq(st.phase, 'play', '한계 전에 종료됨');
        eq(st.sinceCapture, R.DRAW_PLIES - 1, '무교전 계수 누적');
      });

      t.it('교전이 발생하면 무교전 계수가 초기화된다', () => {
        const st = bareState();
        st.sinceCapture = 250;
        put(st, 94, piece('A', 'rank', 9));
        put(st, 84, piece('B', 'rank', 4));
        put(st, 4, piece('B', 'rank', 5));
        R.applyMove(st, 94, 84);
        eq(st.sinceCapture, 0, '교전 후 계수 초기화 실패');
        eq(st.phase, 'play', '교전만으로 종료됨');
      });
    });

    /* ═════ 10-1. 수 되돌리기 — 정보 은닉 판정 ═════
       정보 은닉 게임에서 되돌리기는 편의 기능이 아니라 규칙 준수의 문제다.
       교전으로 정체·전과·하한 정보를 본 뒤 무르면 그 정보를 공짜로 얻은 채
       같은 국면을 다시 둘 수 있다. 여기서는 그 차단이 실제로 성립하는지 본다. */
    t.group('수 되돌리기', () => {
      t.it('교전 없는 수는 되돌릴 수 있다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        put(st, 4, piece('B', 'rank', 5));
        const snap = R.cloneState(st);
        const res = R.applyMove(st, 94, 84);
        assert(res.ok, '이동 실패');
        eq(R.undoLeaksInfo(snap, st), false, '조용한 이동인데 되돌리기가 거부됨');
      });

      t.it('조용한 이동만 있으면 어느 지점으로도 되돌릴 수 있다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        put(st, 4, piece('B', 'rank', 5));
        const s0 = R.cloneState(st);
        R.applyMove(st, 94, 84);
        const s1 = R.cloneState(st);
        eq(R.undoLeaksInfo(s0, s1), false, 's1 → s0 이 거부됨');
        eq(R.undoLeaksInfo(s0, st), false, 's0 → 현재가 거부됨');
      });

      t.it('교전이 있었으면 되돌릴 수 없다 (정체 확인 후 무르기 차단)', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 9));
        put(st, 84, piece('B', 'rank', 5));
        const snap = R.cloneState(st);
        R.applyMove(st, 94, 84);
        eq(st.losses.B.length, 1, '수비 전사 기록');
        eq(R.undoLeaksInfo(snap, st), true, '교전 후 되돌리기가 허용됨');
      });

      t.it('격퇴(공격자 전사)도 되돌릴 수 없다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 4));
        put(st, 84, piece('B', 'rank', 8));
        const snap = R.cloneState(st);
        R.applyMove(st, 94, 84);
        eq(st.losses.A.length, 1, '공격자 전사 기록');
        eq(R.undoLeaksInfo(snap, st), true, '격퇴 후 되돌리기가 허용됨');
      });

      t.it('동급 양측 제거도 되돌릴 수 없다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 7));
        put(st, 84, piece('B', 'rank', 7));
        const snap = R.cloneState(st);
        R.applyMove(st, 94, 84);
        eq(st.losses.A.length, 1, 'A 전사');
        eq(st.losses.B.length, 1, 'B 전사');
        eq(R.undoLeaksInfo(snap, st), true, '양측 제거 후 되돌리기가 허용됨');
      });

      t.it('하한 정보(C안)만 늘어도 지식 지문이 달라진다', () => {
        const st = bareState();
        const def = put(st, 84, piece('B', 'rank', 8));
        const snap = R.cloneState(st);
        def.intel = { minRank: 5, maybeBomb: true };
        eq(R.undoLeaksInfo(snap, st), true, '하한 정보 변화를 감지하지 못함');
      });

      t.it('스냅샷은 원본과 독립이다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        const snap = R.cloneState(st);
        st.board[94].known = true;
        st.board[94].rank = 9;
        eq(snap.board[94].known, false, '스냅샷이 원본 변경에 오염됨');
        eq(snap.board[94].rank, 5, '스냅샷 계급이 오염됨');
      });

      t.it('복원은 판·차례·수 카운터·무교전 계수를 모두 되돌린다', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        put(st, 4, piece('B', 'rank', 5));
        st.sinceCapture = 7;
        const snap = R.cloneState(st);
        const beforePlies = st.plies;

        R.applyMove(st, 94, 84);
        eq(st.plies, beforePlies + 1, '수 증가');
        eq(st.turn, 'B', '차례 이전');
        eq(st.sinceCapture, 8, '무교전 계수 증가');

        const back = R.cloneState(snap);
        eq(back.plies, beforePlies, '수 카운터 미복원');
        eq(back.turn, 'A', '차례 미복원');
        eq(back.sinceCapture, 7, '무교전 계수 미복원');
        deepEq(back.board, snap.board, '판 미복원');
        eq(back.log.length, snap.log.length, '기록 미복원');
      });
    });


    /* ═════ 10-2. 대국 보관함 (저장 / 불러오기 / 파일) ═════
       실제 localStorage 를 건드리지 않도록 **가짜 저장소를 주입**한다.
       사용자의 기존 대국 기록을 테스트가 오염시키면 안 되기 때문이다. */
    t.group('대국 보관함', () => {
      const A = SG.Archive;

      function fakeStore() {
        const map = {};
        return {
          getItem: k => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null),
          setItem: (k, v) => { map[k] = String(v); },
          removeItem: k => { delete map[k]; },
          raw: map
        };
      }

      t.it('보관함 모듈이 로드되어 있다', () => {
        assert(!!A && typeof A.create === 'function', 'SG.Archive 없음');
        assert(A.KEY !== 'stratego.fieldprotocol.v2', '자동 저장 키와 충돌');
      });

      t.it('저장한 대국을 목록에서 찾을 수 있다', () => {
        const ar = A.create(fakeStore());
        const st = seededState();
        startPlay(st);

        const s = ar.save(st);
        assert(s.ok, '저장 실패: ' + s.msg);

        const l = ar.list();
        assert(l.ok, '목록 실패: ' + l.msg);
        eq(l.items.length, 1, '목록 건수');
        eq(l.items[0].id, s.id, 'id 불일치');
        assert(l.items[0].label.length > 0, '라벨이 비어 있음');
      });

      t.it('불러온 상태가 저장 시점과 일치한다', () => {
        const ar = A.create(fakeStore());
        const st = seededState();
        startPlay(st);
        R.applyMove(st, 94, 84);                 // 실제로 한 수 둔 상태

        const s = ar.save(st);
        assert(s.ok, '저장 실패');

        const g = ar.loadState(s.id);
        assert(g.ok, '불러오기 실패: ' + g.msg);
        /* 정규화를 거쳤으므로 save 결과끼리 비교한다 */
        deepEq(R.save(g.state), R.save(st), '복원 상태 불일치');
        eq(g.state.turn, st.turn, '차례 불일치');
        eq(g.state.plies, st.plies, '수 카운터 불일치');
      });

      t.it('목록 메타데이터에 기물 정체가 담기지 않는다', () => {
        const ar = A.create(fakeStore());
        const st = seededState();
        startPlay(st);
        const s = ar.save(st);
        assert(s.ok, '저장 실패');

        const it = ar.list().items[0];
        const m = it.meta;
        eq(Object.prototype.hasOwnProperty.call(m, 'board'), false, '메타에 판 배열 포함');
        eq(Object.prototype.hasOwnProperty.call(m, 'reserve'), false, '메타에 예비 병력 포함');
        eq(Object.prototype.hasOwnProperty.call(m, 'log'), false, '메타에 기록 포함');

        /* 기물 id·계급 표기가 새지 않아야 한다 */
        const txt = JSON.stringify(m) + '|' + it.label;
        eq(txt.indexOf('"id"') < 0, true, '메타에 기물 id 노출');
        for (const row of R.ROSTER) {
          eq(txt.indexOf(row.name) < 0, true, '메타에 계급명 노출: ' + row.name);
        }
        /* 전과 개수는 양측 공개 정보이므로 포함해도 안전하다 */
        eq(typeof m.lostA, 'number', '전과 개수 누락');
        eq(typeof m.lostB, 'number', '전과 개수 누락');
      });

      t.it('보관 한도를 넘으면 오래된 기록부터 밀려난다', () => {
        const ar = A.create(fakeStore());
        const keep = [];
        for (let i = 0; i < A.MAX_SLOTS + 3; i++) {
          const st = seededState();
          startPlay(st);
          const s = ar.save(st);
          assert(s.ok, '저장 실패');
          keep.push(s.id);
        }
        const items = ar.list().items;
        eq(items.length, A.MAX_SLOTS, '한도 초과');
        eq(items.some(x => x.id === keep[0]), false, '가장 오래된 기록이 남음');
        eq(items.some(x => x.id === keep[keep.length - 1]), true, '최신 기록이 밀려남');
      });

      t.it('삭제하면 목록에서 사라진다', () => {
        const ar = A.create(fakeStore());
        const st = seededState();
        startPlay(st);
        const s = ar.save(st);
        assert(ar.remove(s.id).ok, '삭제 실패');
        eq(ar.list().items.length, 0, '삭제 후에도 남음');
        eq(ar.loadState(s.id).ok, false, '삭제한 기록을 불러옴');
      });

      t.it('손상된 보관함은 지우지 않고 읽기 실패로 알린다', () => {
        const store = fakeStore();
        store.setItem(A.KEY, '{ 깨진 JSON');
        const ar = A.create(store);

        const l = ar.list();
        eq(l.ok, false, '손상 데이터를 정상으로 판정');
        assert(l.msg.length > 0, '사유 없음');
        /* 원본을 삭제·덮어쓰지 않아야 한다 */
        eq(store.getItem(A.KEY), '{ 깨진 JSON', '손상 데이터가 변형됨');
      });

      t.it('저장 공간이 없으면 실패를 알리고 예외를 던지지 않는다', () => {
        const ar = A.create({
          getItem: () => null,
          setItem: () => { throw new Error('QuotaExceededError'); },
          removeItem: () => {}
        });
        const st = seededState();
        startPlay(st);
        const s = ar.save(st);
        eq(s.ok, false, '용량 초과인데 성공으로 반환');
        assert(s.msg.indexOf('공간') >= 0, '사유 불일치: ' + s.msg);
      });

      t.it('파일 내보내기 → 가져오기 왕복이 성립한다', () => {
        const ar = A.create(fakeStore());
        const st = seededState();
        startPlay(st);
        R.applyMove(st, 94, 84);

        const json = ar.toJson({
          savedAt: new Date().toISOString(),
          label: '', meta: ar.metaOf(R.save(st)), state: R.save(st)
        });
        assert(json.indexOf('stratego-field-protocol') >= 0, '파일 표식 없음');

        const imp = ar.importJson(json);
        assert(imp.ok, '가져오기 실패: ' + imp.msg);

        const g = ar.loadState(imp.id);
        assert(g.ok, '가져온 기록 불러오기 실패');
        deepEq(R.save(g.state), R.save(st), '가져온 상태 불일치');
      });

      t.it('잘못된 파일은 거부한다', () => {
        const ar = A.create(fakeStore());
        eq(ar.importJson('not json').ok, false, 'JSON 아님 통과');
        eq(ar.importJson('{"a":1}').ok, false, '기록 아님 통과');
        eq(ar.importJson(JSON.stringify({ record: { state: { v: 2 } } })).ok, false,
          '손상된 상태 통과');
        eq(ar.list().items.length, 0, '거부했는데 보관됨');
      });

      t.it('가져온 기록은 검증을 통과한 정규화 상태로 보관된다', () => {
        const ar = A.create(fakeStore());
        const st = seededState();
        startPlay(st);
        /* 불필요·위험한 필드를 섞은 외부 파일을 흉내 낸다 */
        const dirty = R.save(st);
        dirty.hacked = '<script>alert(1)</script>';
        dirty.board[0] = Object.assign({}, dirty.board[0], { evil: true });

        const imp = ar.importJson(JSON.stringify({ record: { state: dirty } }));
        assert(imp.ok, '가져오기 실패: ' + imp.msg);

        const rec = ar.get(imp.id).record;
        eq(Object.prototype.hasOwnProperty.call(rec.state, 'hacked'), false,
          '알 수 없는 필드가 보관됨');
        assert(rec.state.board[0] === null ||
          !Object.prototype.hasOwnProperty.call(rec.state.board[0], 'evil'),
        '기물에 알 수 없는 필드가 보관됨');
      });
    });


    t.group('불법 수 거부', () => {
      t.it('전투 단계가 아니면 거부', () => {
        const st = R.newState({});                    // phase = setup
        eq(R.applyMove(st, 94, 84).ok, false, '배치 단계인데 이동 허용');
      });

      t.it('출발·도착이 같으면 거부', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));
        eq(R.applyMove(st, 94, 94).ok, false, '제자리 이동 허용');
      });

      t.it('빈 칸에서 출발하면 거부', () => {
        const st = bareState();
        put(st, 4, piece('B', 'rank', 5));
        eq(R.applyMove(st, 95, 94).ok, false, '빈 칸 이동 허용');
      });

      t.it('상대 기물을 움직이면 거부', () => {
        const st = bareState();
        put(st, 4, piece('B', 'rank', 5));
        eq(R.applyMove(st, 4, 5).ok, false, '차례 아닌 진영 이동 허용');
      });

      t.it('폭탄·깃발은 이동 불가로 거부', () => {
        const st = bareState();
        put(st, 94, piece('A', 'bomb', null));
        put(st, 93, piece('A', 'flag', null));
        eq(R.applyMove(st, 94, 84).ok, false, '폭탄 이동 허용');
        eq(R.applyMove(st, 93, 83).ok, false, '깃발 이동 허용');
      });

      t.it('이동 범위 밖은 illegal 사유로 거부', () => {
        const st = bareState();
        put(st, 94, piece('A', 'rank', 5));           // 일반 기물은 1칸
        put(st, 4, piece('B', 'rank', 5));
        const res = R.applyMove(st, 94, 74);
        eq(res.ok, false, '2칸 이동 허용');
        eq(res.reason, 'illegal', '거부 사유 코드');
        eq(st.board[94] !== null, true, '거부됐는데 기물이 사라짐');
        eq(st.plies, 0, '거부됐는데 수가 증가함');
      });
    });

    /* ═════ 11. 배치 확정 절차 ═════ */
    t.group('배치 확정', () => {
      t.it('A 확정 → B 차례로 이전', () => {
        const st = R.newState({});
        eq(st.phase, 'setup', '초기 단계');
        const r = R.confirmSetup(st);
        assert(r.ok, '확정 실패: ' + r.msg);
        eq(st.turn, 'B', '차례 이전 실패');
        eq(st.phase, 'setup', '한쪽 확정만으로 전투 시작');
        eq(st.confirmed.A, true, '확정 플래그');
      });

      t.it('B 확정 → 전투 단계 진입', () => {
        const st = R.newState({});
        R.confirmSetup(st);
        const r = R.confirmSetup(st);
        eq(r.phase, 'play', '반환 단계 불일치');
        eq(st.phase, 'play', '전투 단계 미진입');
        eq(st.turn, 'A', '선수 차례 불일치');
        const last = st.log[st.log.length - 1];
        eq(last.type, 'notice', '개시 기록 종류');
      });

      t.it('전투 단계에서는 확정 불가', () => {
        const st = bareState();
        eq(R.confirmSetup(st).ok, false, '전투 중 확정 허용');
      });
    });

    /* ═════ 12. 시점 판정 ═════ */
    t.group('시점 판정', () => {
      t.it('AI 모드는 사람 진영 시점 고정', () => {
        const st = R.newState({ mode: 'ai', humanSide: 'B' });
        st.turn = 'A';                                 // AI 차례여도
        eq(R.viewerOf(st), 'B', 'AI 모드 시점이 흔들림');
      });

      t.it('핫시트는 현재 차례 시점', () => {
        const st = R.newState({ mode: 'hotseat' });
        st.turn = 'B';
        eq(R.viewerOf(st), 'B', '핫시트 B 시점');
        st.turn = 'A';
        eq(R.viewerOf(st), 'A', '핫시트 A 시점');
      });
    });

    /* ═════ 13. 표시 유틸 ═════ */
    t.group('표시 유틸', () => {
      t.it('전과 요약 — 손실 없으면 —', () => {
        eq(R.summarizeLosses([]), '—', '빈 손실 표기');
        eq(R.summarizeLosses(null), '—', 'null 손실 표기');
      });

      t.it('전과 요약 — 기물 이름 연결', () => {
        const list = [piece('A', 'rank', 5), piece('A', 'bomb', null)];
        const out = R.summarizeLosses(list);
        assert(out.indexOf('중위') >= 0, '계급명 누락: ' + out);
        assert(out.indexOf('폭탄') >= 0, '폭탄명 누락: ' + out);
        assert(out.indexOf(' · ') >= 0, '구분자 누락: ' + out);
      });

      t.it('잔여 병력 계산', () => {
        const st = seededState();
        eq(R.remaining(st, 'A'), 40, '초기 잔여');
        st.board[94] = null;
        eq(R.remaining(st, 'A'), 39, '제거 후 잔여');
        eq(R.remaining(st, 'B'), 40, '상대 잔여 불변');
      });

      t.it('로그 분류 — 이동·교전·깃발·공지', () => {
        eq(R.logClass({ type: 'move' }), '', '이동 분류');
        eq(R.logClass({ type: 'clash', code: 'rank' }), 'kill', '교전 분류');
        eq(R.logClass({ type: 'clash', code: 'flag' }), 'flag', '깃발 분류');
        eq(R.logClass({ type: 'notice', cls: 'flag' }), 'flag', '공지 분류');
        eq(R.logClass({ type: 'over', cls: '' }), '', '종료 분류');
      });
    });

    /* ═════ 14. 합법 수 판정 ═════ */
    t.group('합법 수 판정', () => {
      t.it('폭탄·깃발만 남으면 합법 수가 없다', () => {
        const st = bareState();
        put(st, 13, piece('B', 'bomb', null));
        put(st, 14, piece('B', 'flag', null));
        eq(R.hasMoves(st, 'B'), false, '합법 수가 있는 것으로 판정');
      });

      t.it('일반 기물이 하나라도 있으면 합법 수가 있다', () => {
        const st = bareState();
        put(st, 13, piece('B', 'bomb', null));
        put(st, 23, piece('B', 'rank', 2));
        eq(R.hasMoves(st, 'B'), true, '합법 수가 없는 것으로 판정');
      });
    });

    /* ═════ 15. 특수 전투의 판 반영 ═════ */
    t.group('특수 전투 판 반영', () => {
      t.it('공병의 폭탄 해체가 판에 반영된다', () => {
        const st = bareState();
        const miner = put(st, 74, piece('A', 'rank', 3));
        const bomb = put(st, 73, piece('B', 'bomb', null));
        put(st, 4, piece('B', 'rank', 5));             // 상대 수도 남겨 둔다
        const res = R.applyMove(st, 74, 73);
        assert(res.ok, '이동 실패');
        eq(res.outcome.code, 'defuse', '판정 사유');
        eq(st.board[73], miner, '공병이 목적지에 없음');
        eq(st.board[74], null, '출발 칸 미정리');
        assert(st.losses.B.indexOf(bomb) >= 0, '폭탄 손실 미기록');
        eq(bomb.known, true, '해체된 폭탄 정체 미공개');
        /* 공병은 생존하므로 은폐 유지 — 상대가 '공병이 어느 진영에 있는지'를
           전투마다 학습하면 폭탄 대응 수가 노출된다. */
        eq(miner.known, false, '생존한 공병의 정체가 공개됨');
      });

      t.it('첩보의 원수 암살이 판에 반영된다', () => {
        const st = bareState();
        const spy = put(st, 74, piece('A', 'rank', 1));
        const marshal = put(st, 73, piece('B', 'rank', 10));
        put(st, 4, piece('B', 'rank', 5));
        const res = R.applyMove(st, 74, 73);
        assert(res.ok, '이동 실패');
        eq(res.outcome.code, 'spy', '판정 사유');
        eq(st.board[73], spy, '첩보 생존 실패');
        assert(st.losses.B.indexOf(marshal) >= 0, '원수 손실 미기록');
      });

      t.it('폭탄이 공격자를 제거하면 공격자만 손실된다', () => {
        const st = bareState();
        const att = put(st, 74, piece('A', 'rank', 9));
        const bomb = put(st, 73, piece('B', 'bomb', null));
        put(st, 4, piece('B', 'rank', 5));
        const res = R.applyMove(st, 74, 73);
        eq(res.outcome.code, 'bomb', '판정 사유');
        eq(st.board[73], bomb, '폭탄이 사라짐');
        eq(st.board[74], null, '공격자 미제거');
        assert(st.losses.A.indexOf(att) >= 0, '공격자 손실 미기록');
        eq(st.losses.B.length, 0, '폭탄이 손실로 기록됨');
      });
    });

    /* ═════ 16. 수동 배치 (A안 · 예비 병력) ═════ */
    /* ═════ 6-3. 난이도 5단계 · 성격 선택 ═════ */
    t.group('난이도 5단계·성격 선택', () => {
      t.it('다섯 단계가 약한 순서로 있고 risk 가 줄어든다', () => {
        eq(AI.LEVELS.join(','), 'novice,cadet,standard,adept,veteran', '단계 목록');
        let prev = Infinity;
        AI.LEVELS.forEach(l => {
          const r = AI.profileOf(l).risk;
          assert(r <= prev, l + ' risk 가 앞 단계보다 큼');
          prev = r;
        });
      });

      t.it('기존 세 단계의 값은 그대로다', () => {
        eq(AI.profileOf('cadet').risk, 1.40, 'cadet'); eq(AI.profileOf('standard').risk, 0.55, 'standard');
        eq(AI.profileOf('veteran').risk, 0, 'veteran');
        eq(AI.doctrineOf('standard'), AI.DOCTRINE.balanced, 'standard 기본 성격');
      });

      t.it('고른 성격이 기본 성격을 덮고, 모르는 값은 기본으로 돌아간다', () => {
        eq(AI.doctrineOf('veteran', 'assault'), AI.DOCTRINE.assault, '덮어쓰기');
        eq(AI.doctrineOf('veteran', 'nope'), AI.DOCTRINE.methodical, '모르는 값');
        eq(AI.doctrineOf('veteran', null), AI.DOCTRINE.methodical, 'null');
      });

      t.it('모든 단계·성격 조합이 합법 수를 고른다', () => {
        const st = bareState();
        st.mode = 'ai'; st.humanSide = 'A'; st.turn = 'B';
        put(st, 74, piece('B', 'rank', 9)); put(st, 64, piece('A', 'rank', 8));
        put(st, 84, piece('B', 'rank', 5)); put(st, 63, piece('A', 'rank', 10));
        ['assault', 'balanced', 'methodical', null].forEach(d => {
          AI.LEVELS.forEach(l => {
            const mv = AI.chooseMove(st, 'B', l, d);
            assert(mv && R.legalTargets(st, mv.from).indexOf(mv.to) >= 0, l + '/' + d + ' 불법 수');
          });
        });
      });

      t.it('성격을 고르지 않은 저장에는 키가 없고, 고르면 왕복된다', () => {
        const a = bareState(); a.doctrine = null;
        assert(!('doctrine' in R.save(a)), '기본 대국 저장에 doctrine 키가 생김');
        const b = bareState(); b.doctrine = 'assault'; b.difficulty = 'adept';
        const back = R.load(JSON.parse(JSON.stringify(R.save(b))));
        eq(back.doctrine, 'assault', '성격 복원'); eq(back.difficulty, 'adept', '난이도 복원');
      });
    });

    t.group('수동 배치 (A안)', () => {
      /* 홈 구역 40칸을 예비 병력으로 순서대로 채운다.
         폭탄·깃발은 후방열에만 놓이므로 그리디로도 항상 40기가 다 들어간다. */
      function fillOwner(st, owner) {
        const cellsList = R.cellsOfRows(R.homeRows(owner));
        for (const idx of cellsList) {
          if (st.board[idx]) continue;
          const pool = R.reserveOf(st, owner);
          for (let k = 0; k < pool.length; k++) {
            if (R.deployPlace(st, owner, pool[k].id, idx).ok) break;
          }
        }
        return R.deployStatus(st, owner);
      }

      t.it('배치 시작 시 40기가 모두 예비 병력으로 돌아온다', () => {
        const st = R.newState({});
        R.placeDeployment(st, 'A');
        eq(R.deployStatus(st, 'A').placed, 40, '자동 배치 후 판 위 기물');

        R.deployStart(st, 'A');
        eq(R.reserveOf(st, 'A').length, 40, '예비 병력 수');
        eq(R.deployStatus(st, 'A').placed, 0, '판 위 기물이 남음');
        eq(st.setupMode, 'manual', '배치 방식 표시');
      });

      t.it('예비 병력을 빈 칸에 놓으면 예비에서 빠진다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        const p = R.reserveOf(st, 'A')[0];
        const res = R.deployPlace(st, 'A', p.id, 94);
        assert(res.ok, '배치 실패: ' + res.msg);
        eq(st.board[94], p, '판에 기물이 없음');
        eq(R.reserveOf(st, 'A').length, 39, '예비 병력 감소 안 됨');
        eq(R.deployStatus(st, 'A').placed, 1, '배치 수 계산');
      });

      t.it('폭탄은 후방 2열 밖으로 배치할 수 없다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        const bomb = R.reserveOf(st, 'A').filter(p => p.kind === 'bomb')[0];
        const bad = R.deployPlace(st, 'A', bomb.id, 60);   // 7행 = 전방
        eq(bad.ok, false, '전방 배치 허용됨');
        assert(bad.msg.indexOf('후방') >= 0, '거부 사유가 후방 제한이 아님: ' + bad.msg);
        eq(st.board[60], null, '거부됐는데 기물이 놓임');
        eq(R.reserveOf(st, 'A').length, 40, '거부됐는데 예비 병력이 줄음');

        assert(R.deployPlace(st, 'A', bomb.id, 94).ok, '후방 배치가 거부됨');
        eq(st.board[94], bomb, '후방 배치 실패');
      });

      t.it('후방 제한이 꺼져 있으면 폭탄을 전방에 배치할 수 있다', () => {
        const st = R.newState({ backLimit: false });
        R.deployStart(st, 'A');
        const bomb = R.reserveOf(st, 'A').filter(p => p.kind === 'bomb')[0];
        assert(R.deployPlace(st, 'A', bomb.id, 60).ok, '제한 꺼짐인데 전방 배치 거부');
      });

      t.it('상대 진영·호수·점유 칸에는 배치할 수 없다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        const pool = R.reserveOf(st, 'A');
        const p = pool[0];

        const enemySide = R.deployPlace(st, 'A', p.id, 4);      // 0행 = B 진영
        eq(enemySide.ok, false, '상대 진영 배치 허용');
        assert(enemySide.msg.indexOf('진영') >= 0, '사유 불일치: ' + enemySide.msg);

        const lake = R.deployPlace(st, 'A', p.id, 42);          // 호수
        eq(lake.ok, false, '호수 배치 허용');

        R.deployPlace(st, 'A', p.id, 90);
        const occupied = R.deployPlace(st, 'A', pool[1].id, 90);
        eq(occupied.ok, false, '점유 칸 배치 허용');
        eq(st.board[90], p, '기존 기물이 덮어써짐');
      });

      t.it('판 안에서 빈 칸으로 이동할 수 있다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        const p = R.reserveOf(st, 'A').filter(q => q.kind === 'rank')[0];
        assert(R.deployPlace(st, 'A', p.id, 70).ok, '초기 배치 실패');

        const res = R.deployMove(st, 'A', 70, 71);
        assert(res.ok, '이동 실패: ' + res.msg);
        eq(st.board[71], p, '이동 결과 없음');
        eq(st.board[70], null, '출발 칸 미정리');

        eq(R.deployMove(st, 'A', 71, 0).ok, false, '상대 진영 이동 허용');
        eq(st.board[71], p, '거부됐는데 기물이 사라짐');
      });

      t.it('기물을 예비 병력으로 되돌릴 수 있다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        const p = R.reserveOf(st, 'A')[0];
        R.deployPlace(st, 'A', p.id, 95);

        const res = R.deployRecall(st, 'A', 95);
        assert(res.ok, '수거 실패');
        eq(st.board[95], null, '판에 기물이 남음');
        eq(R.reserveOf(st, 'A').length, 40, '예비 병력 복귀 안 됨');
      });

      t.it('40기를 다 놓기 전에는 배치를 확정할 수 없다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        const r = R.confirmSetup(st);
        eq(r.ok, false, '미완료 상태에서 확정 허용');
        assert(r.msg.indexOf('예비') >= 0, '사유 불일치: ' + r.msg);
        eq(st.confirmed.A, false, '확정 플래그가 섰음');
        eq(st.turn, 'A', '차례가 넘어감');
      });

      t.it('40기를 모두 놓으면 확정되고 다음 진영으로 넘어간다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        const status = fillOwner(st, 'A');
        eq(status.reserve, 0, '예비 병력 잔여');
        eq(status.placed, 40, '배치 수');
        eq(status.complete, true, '완료 판정');

        const r = R.confirmSetup(st);
        assert(r.ok, '확정 실패: ' + r.msg);
        eq(st.confirmed.A, true, '확정 플래그');
        eq(st.turn, 'B', '차례 이전');
      });

      t.it('자동 배치 상태는 확정 검사를 건너뛴다', () => {
        const st = R.newState({});
        R.placeDeployment(st, 'A');
        eq(st.setupMode, 'auto', '자동 배치 표시');
        assert(R.confirmSetup(st).ok, '자동 배치인데 확정 거부');
      });

      t.it('무작위 배치 버튼은 예비 병력까지 포함해 40기를 다시 뽑는다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        R.deployPlace(st, 'A', R.reserveOf(st, 'A')[0].id, 94);
        eq(R.deployStatus(st, 'A').placed, 1, '사전 배치');

        R.deployRandom(st, 'A', R.rngFrom(4242));
        const status = R.deployStatus(st, 'A');
        eq(status.reserve, 0, '예비 병력이 남음');
        eq(status.placed, 40, '재배치 기물 수');
        eq(st.setupMode, 'auto', '재배치 후 방식 표시');
      });

      t.it('수동 배치 상태가 저장·복원에서 유지된다', () => {
        const st = R.newState({});
        R.deployStart(st, 'A');
        R.deployPlace(st, 'A', R.reserveOf(st, 'A')[0].id, 94);
        eq(R.reserveOf(st, 'A').length, 39, '사전 예비 병력');

        const back = R.load(R.save(st));
        assert(!!back, '복원 실패');
        eq(back.setupMode, 'manual', '배치 방식 유실');
        eq(R.reserveOf(back, 'A').length, 39, '예비 병력 유실');
        eq(back.board[94] !== null, true, '판 위 기물 유실');
        deepEq(R.save(back), R.save(st), '수동 배치 왕복 불일치');
      });

      t.it('자동 배치 저장본에는 수동 배치 키가 생기지 않는다', () => {
        const st = seededState();
        const raw = R.save(st);
        eq(Object.prototype.hasOwnProperty.call(raw, 'setupMode'), false, 'setupMode 키 생성됨');
        eq(Object.prototype.hasOwnProperty.call(raw, 'reserve'), false, 'reserve 키 생성됨');

        const back = R.load(raw);
        eq(back.setupMode, 'auto', '자동 배치로 해석되지 않음');
        deepEq(R.save(back), raw, '구 저장본 왕복 불일치');
      });
    });

    const passed = t.results.filter(r => r.ok).length;
    return {
      results: t.results,
      passed: passed,
      failed: t.results.length - passed,
      total: t.results.length,
      ok: passed === t.results.length
    };
  }

  SG.SelfTest = { run: run };
})(typeof window !== 'undefined' ? window : globalThis);
