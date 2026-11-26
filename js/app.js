/* =========================================================================
   Stratego FIELD PROTOCOL — UI 컨트롤러
   의존: window.SG.Rules, window.SG.AI, window.SG.SelfTest
   모든 규칙 판정은 엔진에 위임하고, 이 파일은 표시와 입력만 담당한다.
   ========================================================================= */
(function (global) {
  'use strict';

  const SG = global.SG;
  const R = SG.Rules;
  const AI = SG.AI;

  const STORE_KEY = 'stratego.fieldprotocol.v2';
  const STORE_BACKUP = 'stratego.fieldprotocol.v2.unreadable';
  /* 보기 설정은 게임 상태와 분리해 저장한다.
     대국 기록(v2 스키마)을 건드리지 않으므로 기존 저장 데이터와 충돌하지 않는다. */
  const STORE_VIEW = 'stratego.fieldprotocol.view';
  /* 처음 하는 방법을 봤는지 — 기존 키 4개와 별개의 새 키다. 지우지 않고 true 로만 쓴다. */
  const STORE_TOUR = 'stratego.fieldprotocol.tour';

  /* ── DOM ────────────────────────────────────────────────────────────── */
  const $ = id => document.getElementById(id);

  const boardEl = $('board');
  const logEl = $('log');
  const statusEl = $('status');
  const hintEl = $('hintbar');
  const livebarEl = $('livebar');
  const livelabelEl = $('livelabel');
  const phasetagEl = $('phasetag');

  const btnMain = $('btnMain');
  const btnUndo = $('btnUndo');
  const btnShuffle = $('btnShuffle');
  const btnForfeit = $('btnForfeit');
  const modeAI = $('modeAI');
  const modeHot = $('modeHot');
  const diffSel = $('difficulty');
  const docSel = $('doctrine');
  const chkReveal = $('chkReveal');
  const chkBackLimit = $('chkBackLimit');
  const chkManual = $('chkManual');

  /* 예비 병력 트레이 (수동 배치) */
  const trayEl = $('tray');
  const trayChipsEl = $('trayChips');
  const trayCountEl = $('trayCount');
  const trayAllBtn = $('trayRecallAll');

  /* 전장 보기 전환 — 지도(기본) / 평원 */
  const boardframeEl = $('boardframe');
  const viewBtns = Array.prototype.slice.call(document.querySelectorAll('.viewbtn'));

  /* 전투 결과 알림 */
  const captureEl = $('capture');

  const sideAEl = $('sideA');
  const sideBEl = $('sideB');
  const casAEl = $('casA');
  const casAListEl = $('casAList');
  const casBEl = $('casB');
  const casBListEl = $('casBList');

  const passEl = $('pass');
  const passFlagEl = $('passFlag');
  const passTitleEl = $('passTitle');
  const passBodyEl = $('passBody');
  const passBtn = $('passBtn');
  const passUndoBtn = $('passUndo');

  const winEl = $('win');
  const winEyebrowEl = $('winEyebrow');
  const winTitleEl = $('winTitle');
  const winSubEl = $('winSub');
  const winBtn = $('winBtn');

  const rulesBtn = $('rulesBtn');
  const rulesEl = $('rules');
  const rulesClose = $('rulesClose');
  const runTestsBtn = $('runTests');
  const testOutEl = $('testOut');

  /* 대국 보관함 */
  const archSaveBtn = $('archSave');
  const archExportBtn = $('archExport');
  const archImportBtn = $('archImport');
  const archFileEl = $('archFile');
  const archMsgEl = $('archMsg');
  const archListEl = $('archList');

  /* ── 런타임 상태 ────────────────────────────────────────────────────── */
  let S = R.newState({ mode: 'ai' });
  const cells = [];
  let selected = null;
  let revealAll = false;
  let pendingPass = false;
  let flashIdx = null;
  let aiToken = 0;
  let lastFocused = null;
  /* 핫시트에서 차례가 넘어간 직후, 패스 화면이 뜨기 전까지는
     "방금 둔 사람"의 시점을 유지해야 상대 기물이 노출되지 않는다. */
  let viewOverride = null;

  /* ── 되돌리기 스택 ─────────────────────────────────────────────────────
     각 수를 두기 **직전** 상태를 스냅샷으로 쌓는다. 되돌리기는 편의 기능이지만
     정보 은닉 게임에서는 규칙 준수의 문제다 — 교전 결과(상대 정체·전과·하한 정보)를
     본 뒤 무르면 그 정보를 공짜로 얻은 채 같은 국면을 다시 둘 수 있다.
     그래서 복원 허용 여부는 규칙 엔진의 undoLeaksInfo() 가 지식 지문으로 판정한다.
     스냅샷은 메모리에만 두며 localStorage 에는 저장하지 않는다(대국 기록 키 불변). */
  const undoStack = [];
  const UNDO_MAX = 40;

  function pushUndo() {
    undoStack.push(R.cloneState(S));
    if (undoStack.length > UNDO_MAX) undoStack.shift();
  }

  /* 되돌리기 — 성공하면 true */
  function doUndo() {
    if (fxBusy) return false;
    /* 핫시트 거버넌스 — 인계 후에는 되돌릴 수 없다.
       인계가 끝난 뒤 지금 화면을 보는 사람은 **방금 상대가 둔 수**를 무르게 되는데,
       상대의 승인 없이 그 수를 되돌리는 것은 2인 대국의 합의 원칙에 어긋난다.
       따라서 핫시트의 되돌리기는 인계 화면(pendingPass)에서만 허용한다. */
    if (S.mode === 'hotseat' && !pendingPass) {
      setHint('<span class="warn">2인 핫시트는 <b>인계 화면</b>에서만 되돌릴 수 있습니다.</span> '
        + '상대의 수를 승인 없이 무르지 않기 위해서입니다.');
      return false;
    }
    if (S.phase !== 'play') {
      setHint('<span class="warn">전투 중에만 수를 되돌릴 수 있습니다.</span>');
      return false;
    }
    /* AI 사고 중에는 버튼도 단축키도 막는다 — 두 경로의 동작이 갈리면
       사용자가 결과를 예측할 수 없다. 잠시 기다리면 다시 열린다. */
    if (S.mode === 'ai' && S.turn !== S.humanSide) {
      setHint('<span class="warn">적이 수를 두는 중입니다. 잠시 후 되돌릴 수 있습니다.</span>');
      return false;
    }
    if (!undoStack.length) {
      setHint('<span class="warn">되돌릴 수가 없습니다.</span>');
      return false;
    }

    /* 목표 스냅샷 — AI 모드는 **사람 차례가 되는 지점**까지 내려간다.
       사람 수 하나만 무르면 AI 가 둔 수가 남아 차례가 어긋난다. */
    let k = undoStack.length - 1;
    if (S.mode === 'ai') {
      while (k >= 0 && undoStack[k].turn !== S.humanSide) k--;
      if (k < 0) k = undoStack.length - 1;
    }
    const target = undoStack[k];

    /* 정보 은닉 판정 — 교전을 건너뛰는 되돌리기는 거부한다.
       되돌리기는 선형이므로, 한 번이라도 지식이 늘면 그 이전 국면으로는
       영원히 돌아갈 수 없다. 따라서 거부 시 스택을 통째로 폐기한다
       (이후에 두는 수는 새 스냅샷부터 정상 동작한다). */
    if (R.undoLeaksInfo(target, S)) {
      undoStack.length = 0;
      setHint('<span class="warn">교전으로 드러난 정보가 있어 되돌릴 수 없습니다.</span> '
        + '전투 결과를 본 뒤 무르면 상대 정체를 공짜로 알게 되기 때문입니다.');
      renderPanel();
      return false;
    }

    aiToken += 1;                 // 예약된 AI 수 무효화
    S = R.cloneState(target);
    undoStack.length = k;         // 목표와 그 위 스냅샷을 소비

    selected = null;
    trayPick = null;
    viewOverride = null;
    pendingPass = false;
    passEl.classList.remove('on');
    hideWin();
    clearCapture();
    clearFx();

    /* 감사 추적 — 되돌리기 사실을 기록에 남긴다 */
    R.notice(S, '수 되돌리기 · ' + S.plies + '수 지점으로 복귀', 'undo');

    render();
    persist();
    setHint('수를 되돌렸습니다. <b>' + sideName(S.turn) + '</b> 차례입니다.');
    return true;
  }

  /* ── 키보드 탐색 상태 (roving tabindex) ───────────────────────────────
     보드는 92개 버튼(호수 8칸 제외)이다. 모든 칸이 Tab 정지점이면 키보드만으로
     판을 가로지르는 데 수십 번의 Tab 이 필요하다. 그래서 Tab 정지점은 보드 전체에
     하나만 두고(focusIdx 칸만 tabIndex=0), 칸 사이 이동은 방향키로 처리한다.
     Enter/Space 는 <button> 기본 동작이라 기존 onCell() 이 그대로 호출된다.
     기본값 94는 ATLAS 진영 하단(E1)이다. */
  let focusIdx = 94;

  /* ── 배치 드래그 앤 드롭 ──────────────────────────────────────────────
     마우스와 터치를 함께 다루기 위해 Pointer Events만 사용한다.
     클릭 교환은 그대로 남겨 둔다 — 드래그가 어려운 환경(키보드 조작 포함)의
     대체 수단이며, 포인터를 거의 움직이지 않으면 기존 클릭으로 처리된다. */
  const DRAG_THRESHOLD = 6;   // 이보다 적게 움직이면 클릭으로 본다(px)
  /* source: 'board'(판 위 기물) | 'tray'(예비 병력). 두 경로가 같은 고스터를 쓴다. */
  let drag = null;
  let suppressClickUntil = 0; // 드래그 직후 발생하는 click 무시용 시각

  /* 예비 병력 트레이 상태 — 고른 기물 종류(tag). 여러 기를 연속 배치할 때 유지된다. */
  let trayPick = null;

  /* ── 영속화 ─────────────────────────────────────────────────────────── */
  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(R.save(S)));
    } catch (err) {
      /* 저장 불가(사생활 보호 모드·용량 초과) — 게임 진행은 계속한다 */
    }
  }

  /* 손상된 기록은 삭제하지 않고 별도 키로 보존한 뒤 새 게임을 시작한다. */
  function restore() {
    let raw;
    try {
      raw = localStorage.getItem(STORE_KEY);
    } catch (err) {
      return null;
    }
    if (!raw) return null;

    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      parsed = null;
    }

    const loaded = parsed ? R.load(parsed) : null;
    if (loaded) return loaded;

    try {
      localStorage.setItem(STORE_BACKUP, raw);
    } catch (err) { /* 백업 실패는 무시 */ }
    return null;
  }

  /* ── 전장 구성 ──────────────────────────────────────────────────────── */
  (function buildBoard() {
    for (let i = 0; i < R.N * R.N; i++) {
      const r = R.rowOf(i), c = R.colOf(i);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cell' + (R.LAKES.has(i) ? ' lake' : '');
      b.dataset.idx = String(i);
      b.style.gridColumn = String(c + 2);
      b.style.gridRow = String(r + 1);

      if (R.LAKES.has(i)) {
        b.tabIndex = -1;
        b.setAttribute('aria-hidden', 'true');
        b.setAttribute('aria-label', R.sq(i) + ' 호수');
        /* 호수는 2×2 블록 두 개다. 블록 내 사분면을 표시해 두면
           CSS가 하나의 수면 이미지를 네 칸에 나눠 그려 이어져 보이게 할 수 있다. */
        b.dataset.lx = String(c % 2);
        b.dataset.ly = String(r - 4);
      } else {
        b.setAttribute('aria-label', R.sq(i) + ' 칸');
        /* roving tabindex — Tab 정지점은 보드 전체에 하나뿐이다.
           칸 사이 이동은 방향키가 담당한다(아래 boardEl keydown 참조). */
        b.tabIndex = (i === focusIdx) ? 0 : -1;
        b.addEventListener('click', () => onCell(i));
        /* 배치 단계에서 기물을 끌어 옮길 수 있게 한다 */
        b.addEventListener('pointerdown', e => onPointerDown(e, i));
      }
      boardEl.appendChild(b);
      cells[i] = b;
    }

    /* 좌표 라벨: 좌측 랭크, 하단 파일 */
    for (let r = 0; r < R.N; r++) {
      const d = document.createElement('div');
      d.className = 'coord rank';
      d.style.gridColumn = '1';
      d.style.gridRow = String(r + 1);
      d.textContent = String(R.N - r);
      boardEl.appendChild(d);
    }
    for (let c = 0; c < R.N; c++) {
      const d = document.createElement('div');
      d.className = 'coord';
      d.style.gridColumn = String(c + 2);
      d.style.gridRow = String(R.N + 1);
      d.textContent = R.FILES[c];
      boardEl.appendChild(d);
    }
  })();

  (function buildRoster() {
    const el = $('roster');
    for (const row of R.ROSTER) {
      const d = document.createElement('div');
      const rk = document.createElement('span');
      rk.textContent = row.rank === null ? '—' : String(row.rank);
      const nm = document.createElement('span');
      nm.textContent = row.name + ' ×' + row.count;
      d.append(rk, nm);
      el.appendChild(d);
    }
  })();

  /* ── 표시 헬퍼 ──────────────────────────────────────────────────────── */
  const sideName = s => (R.SIDE[s] ? R.SIDE[s].name : s);  function viewer() {
    if (viewOverride) return viewOverride;
    return S.mode === 'ai' ? S.humanSide : S.turn;
  }
  const isHumanTurn = () => S.mode !== 'ai' || S.turn === S.humanSide;

  function setHint(html) {
    hintEl.innerHTML = html;
  }

  /* ── 낭독 전용 알림 ────────────────────────────────────────────────
     #announce 는 새 사건 **한 건**만 담는 라이브 리전이다.
     #log 는 60줄을 매 렌더마다 다시 그리므로 라이브 리전으로 둘 수 없다
     (실측: 기물을 '선택'만 해도 1031자 ≈ 3분이 재낭독되었다).

     같은 문구가 연속되면 일부 스크린리더가 재낭독을 생략하므로,
     먼저 비우고 다음 틱에 채워 DOM 변화를 확실히 만든다. */
  const announceEl = $('announce');
  let announceTimer = 0;

  function announce(text) {
    if (!announceEl) return;
    const msg = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!msg) return;
    announceEl.textContent = '';
    if (announceTimer) clearTimeout(announceTimer);
    announceTimer = window.setTimeout(() => {
      announceTimer = 0;
      announceEl.textContent = msg;
    }, 30);
  }

  /* 방금 기록된 항목을 현재 시점 기준으로 낭독한다.
     시각 기록과 **같은 리댁션**을 거치므로 정보 은닉 규칙이 낭독에도 그대로 적용된다. */
  function announceLastLog() {
    if (!S.log.length) return;
    announce(R.logText(S.log[S.log.length - 1], viewer()));
  }

  /* ── 렌더 ───────────────────────────────────────────────────────────── */
  function render() {
    const view = viewer();

    /* 단계에 따라 커서·터치 동작을 바꾸려면 CSS가 단계를 알아야 한다.
       배치 단계에서만 "잡기" 커서와 touch-action:none 을 적용한다. */
    boardEl.setAttribute('data-phase', S.phase);
    for (let i = 0; i < R.N * R.N; i++) {
      const cell = cells[i];
      if (!cell || R.LAKES.has(i)) continue;

      cell.classList.remove('from', 'to', 'hint', 'cap');
      cell.textContent = '';

      const p = S.board[i];
      if (!p) continue;

      const isOwn = p.owner === view;
      const show = revealAll || isOwn || p.known;

      const d = document.createElement('div');
      d.className = 'piece ' + p.owner.toLowerCase();

      if (show) {
        d.classList.add(isOwn || revealAll ? 'own' : 'enemy');
        if (!isOwn && !revealAll) d.classList.add('revealed');

        /* 계급 일러스트 — 정체가 드러난 기물만 실제 아이콘을 받는다 */
        const art = document.createElement('span');
        art.className = 'art';
        if (SG.Art && SG.Art.has(p)) {
          art.innerHTML = SG.Art.forPiece(p);
        } else {
          art.textContent = R.pieceGlyph(p);
        }
        d.appendChild(art);

        /* 계급 번호 — 좌상단 보조 표식. 일러스트가 주(主), 번호는 빠른 확인용이다.
           깃발·폭탄은 계급이 없으므로 번호를 붙이지 않는다(영상 사양과 동일).
           이름은 기물 면에 쓰지 않는다 — 좁은 칸에서 아이콘을 잡아먹기 때문이다.
           대신 title 과 aria-label 이 같은 정보를 계속 제공한다. */
        if (p.kind === 'rank' && p.rank != null) {
          const rk = document.createElement('span');
          rk.className = 'rk';
          rk.textContent = String(p.rank);
          d.appendChild(rk);
        }

        d.title = R.pieceLabel(p);
        cell.setAttribute('aria-label',
          R.sq(i) + ' ' + sideName(p.owner) + ' ' + R.pieceLabel(p));
      } else {
        /* 은폐 기물 — 계급·종류와 무관한 단일 실루엣만 넣는다.
           여기에 계급별 아이콘을 숨겨 두면 DOM에 정체가 남아 정보가 새어 나간다. */
        d.classList.add('enemy');
        const art = document.createElement('span');
        art.className = 'art veiled';
        art.innerHTML = SG.Art ? SG.Art.concealed() : '';
        d.appendChild(art);

        /* C안 — 격퇴로 누적된 하한 정보만 배지로 표시한다.
           정확한 계급이 아니라 "이 정도보다 강하다"는 범위이므로 은닉 원칙과 충돌하지 않는다.
           revealAll(연습·검증 모드)에서는 정체가 이미 보이므로 배지를 달지 않는다. */
        const intel = !revealAll && p.intel ? p.intel : null;
        const intelText = intel ? R.intelLabel(intel) : '';
        if (intelText) {
          const badge = document.createElement('span');
          badge.className = 'intel';
          badge.textContent = intelText;
          /* 배지 숫자만으로는 그 계급이 무엇인지 알 수 없다.
             마우스를 올리면 계급명까지 읽히도록 설명을 붙인다.
             aria-label 은 칸 전체가 이미 갖고 있으므로 배지는 장식으로 둔다. */
          badge.title = R.intelTitle(intel);
          d.appendChild(badge);
        }

        cell.setAttribute('aria-label', intelText
          ? R.sq(i) + ' 미확인 병력 · ' + R.intelTitle(intel)
          : R.sq(i) + ' 미확인 병력');
      }

      if (selected === i) d.classList.add('sel');
      if (flashIdx === i) d.classList.add('flash');

      cell.appendChild(d);
    }

    /* 직전 이동 표시 */
    if (S.last) {
      if (cells[S.last.from]) cells[S.last.from].classList.add('from');
      if (cells[S.last.to]) cells[S.last.to].classList.add('to');
    }

    /* 이동 가능 칸 */
    if (selected !== null && S.phase === 'play') {
      for (const t of R.legalTargets(S, selected)) {
        cells[t].classList.add('hint');
        if (S.board[t]) cells[t].classList.add('cap');
      }
    }

    renderPanel();
    renderCapture();
    renderTray();
  }

  /* ── 전투 결과 알림 ───────────────────────────────────────────────────
     교전이 일어나면 "무엇을 잡았는지"를 판 위에 즉시 표시한다.
     문구는 고정하지 않고 현재 시점(viewer) 기준으로 매번 다시 그린다.
     핫시트에서 차례가 넘어가면 같은 교전이 상대에게는 '손실'로 보여야 하기 때문이다. */
  let lastCap = null;

  function noteCapture(att, def, res) {
    /* 교전이 아니면 직전 전투 결과를 유지한다.
       조용한 이동에서 지워 버리면 AI가 응수하는 순간 방금 잡은 기물 표시가
       사라져, 사용자가 무엇을 잡았는지 확인할 틈이 없다. */
    if (!res || !res.attack) return;
    lastCap = { att: att, def: def, outcome: res.outcome, to: res.to };
  }

  function clearCapture() {
    lastCap = null;
    if (captureEl) captureEl.textContent = '';
  }

  function renderCapture() {
    if (!captureEl) return;
    captureEl.textContent = '';
    if (!lastCap || !lastCap.outcome || S.phase === 'setup') return;

    const view = viewer();
    const isMine = lastCap.att.owner === view;
    const o = lastCap.outcome;

    const box = document.createElement('div');
    let cls = 'cap';
    let label = '';
    let out = '';
    const dead = [];   /* { 패, 아군인가 } */

    if (o.code === 'flag') {
      cls += ' win';
      label = '깃발';
      out = isMine ? '깃발 점령' : '깃발 상실';
      dead.push([lastCap.def, !isMine]);
    } else if (o.winner === 'att') {
      /* 공격자 승 — 수비자가 제거된다 */
      cls += isMine ? ' win' : ' lose';
      label = isMine ? '포획' : '손실';
      out = isMine ? '적 기물 제거' : '아군 기물 제거됨';
      dead.push([lastCap.def, !isMine]);
    } else if (o.winner === 'def') {
      /* 수비자 승 — 공격자가 제거된다 */
      cls += isMine ? ' lose' : ' win';
      label = isMine ? '손실' : '격퇴';
      out = isMine ? '공격 실패' : '적 공격 격퇴';
      dead.push([lastCap.att, isMine]);
    } else {
      cls += ' trade';
      label = '교환';
      out = '양측 제거';
      dead.push([lastCap.att, isMine]);
      dead.push([lastCap.def, !isMine]);
    }

    /* 판정 사유를 덧붙여 왜 그렇게 됐는지 알 수 있게 한다.
       단, 사유가 '생존한 기물의 정체'를 알려 주는 경우는 소유자에게만 표시한다.
       폭탄은 격퇴 후에도 판에 남으므로, 공격자에게 '폭탄에 격퇴'를 보여 주면
       그 수비 기물이 폭탄이라는 정체가 그대로 노출된다(정보 은닉 원칙 위반).
       반면 폭탄 해체와 원수 암살은 제거된 기물의 종류를 말하므로 양측 공개가 맞다. */
    if (o.code === 'defuse') out += ' · 폭탄 해체';
    else if (o.code === 'spy') out += ' · 원수 암살';
    else if (o.code === 'bomb' && !isMine) out += ' · 폭탄에 격퇴';

    box.className = cls;

    const lb = document.createElement('span');
    lb.className = 'lb';
    lb.textContent = label;
    box.appendChild(lb);

    for (const [p, mine] of dead) {
      if (!p) continue;
      box.appendChild(chipFor(p, mine ? 'mine' : 'foe'));
    }

    const tt = document.createElement('span');
    tt.className = 'out';
    tt.textContent = out;
    box.appendChild(tt);

    captureEl.appendChild(box);
  }

  /* 손실 기물을 아이콘 칩으로 그린다.
     텍스트 한 줄 + 말줄임으로 두면 뒤쪽 기물이 잘려 "무엇을 잃었는지" 확인할 수 없다. */
  function chipFor(p, cls) {
    const chip = document.createElement('span');
    chip.className = 'chip ' + (cls || '') + ' ' + String(p.owner).toLowerCase();
    chip.title = R.pieceLabel(p);

    const ic = document.createElement('span');
    ic.className = 'ci';
    if (SG.Art && SG.Art.has(p)) ic.innerHTML = SG.Art.forPiece(p);
    else ic.textContent = R.pieceGlyph(p);

    const nm = document.createElement('span');
    nm.textContent = R.pieceLabel(p);

    chip.append(ic, nm);
    return chip;
  }
  function renderLossChips(el, list) {
    if (!el) return;
    el.textContent = '';
    if (!list || !list.length) {
      const none = document.createElement('span');
      none.className = 'chip none';
      none.textContent = '—';
      el.appendChild(none);
      return;
    }
    for (const p of list) el.appendChild(chipFor(p));
  }

  /* ── 예비 병력 트레이 ──────────────────────────────────────────────────
     수동 배치에서만 나타난다. 40기를 한 화면에 늘어놓으면 모바일에서 조작이
     불가능하므로, 편성표(종류) 단위로 묶어 칩 하나가 "그 종류 전부"를 대표한다. */
  function renderTray() {
    if (!trayEl) return;

    const owner = setupOwner();
    const show = S.phase === 'setup'
      && S.setupMode === 'manual'
      && !pendingPass
      && isHumanTurn();
    trayEl.hidden = !show;
    if (!show) { trayPick = null; return; }

    const pool = R.reserveOf(S, owner);
    const st = R.deployStatus(S, owner);
    trayCountEl.textContent = st.reserve + '기';

    /* 고른 종류가 이미 다 놓였으면 선택을 해제한다 */
    if (trayPick && !reserveList(owner, trayPick).length) trayPick = null;

    trayChipsEl.textContent = '';
    if (!pool.length) {
      const done = document.createElement('p');
      done.className = 'trayempty';
      done.textContent = '배치 완료 — 예비 병력이 없습니다. 배치 확정을 누르십시오.';
      trayChipsEl.appendChild(done);
      return;
    }

    /* 편성표 순서를 유지해 칩 위치가 흔들리지 않게 한다 */
    for (const row of R.ROSTER) {
      const tag = R.tag(row.kind, row.rank);
      const list = reserveList(owner, tag);
      if (!list.length) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'traychip' + (trayPick === tag ? ' on' : '');
      btn.dataset.tag = tag;
      btn.setAttribute('aria-pressed', trayPick === tag ? 'true' : 'false');
      btn.title = R.pieceLabel(list[0]) + ' — 끌어다 놓거나 눌러 선택한 뒤 칸을 누르십시오';

      const ic = document.createElement('span');
      ic.className = 'ci';
      if (SG.Art && SG.Art.has(list[0])) ic.innerHTML = SG.Art.forPiece(list[0]);
      else ic.textContent = R.pieceGlyph(list[0]);

      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = R.pieceLabel(list[0]);

      const cnt = document.createElement('span');
      cnt.className = 'ct';
      cnt.textContent = '×' + list.length;

      btn.append(ic, nm, cnt);
      /* 칩을 끌면 판으로 바로 배치된다 (마우스·터치 공용) */
      btn.addEventListener('pointerdown', e => onTrayPointerDown(e, tag));
      btn.addEventListener('click', () => {
        if (Date.now() < suppressClickUntil) return;
        trayPick = trayPick === tag ? null : tag;
        selected = null;
        render();
        setHint(trayPick
          ? '<b>' + R.pieceLabel(list[0]) + '</b>를 골랐습니다. 놓을 빈 칸을 누르십시오.'
          : '선택을 해제했습니다.');
      });
      trayChipsEl.appendChild(btn);
    }
  }

  function renderPanel() {
    /* 전과 — 개수와 손실 기물 칩 */
    casAEl.textContent = String(S.losses.A.length);
    casBEl.textContent = String(S.losses.B.length);
    renderLossChips(casAListEl, S.losses.A);
    renderLossChips(casBListEl, S.losses.B);

    /* 기록 — 현재 뷰어 기준으로 리댁션 */
    const view = viewer();
    if (!S.log.length) {
      logEl.textContent = '';
      const em = document.createElement('p');
      em.className = 'empty';
      em.textContent = '기록 없음';
      logEl.appendChild(em);
    } else {
      const frag = document.createDocumentFragment();
      for (const entry of S.log.slice(-60)) {
        const row = document.createElement('p');
        const cls = R.logClass(entry);
        if (cls) row.className = cls;

        const tag = document.createElement('span');
        tag.className = 't';
        tag.textContent = entry.type === 'move' || entry.type === 'clash'
          ? (entry.actor === view ? '나' : '적')
          : '·';

        const body = document.createElement('span');
        body.textContent = R.logText(entry, view);

        row.append(tag, body);
        frag.appendChild(row);
      }
      logEl.textContent = '';
      logEl.appendChild(frag);
      logEl.scrollTop = logEl.scrollHeight;
    }

    /* 차례 표시 */
    sideAEl.classList.toggle('on', S.turn === 'A' && S.phase !== 'over');
    sideBEl.classList.toggle('on', S.turn === 'B' && S.phase !== 'over');

    phasetagEl.textContent = S.phase === 'setup' ? 'SETUP'
      : S.phase === 'over' ? 'CLOSED' : 'LIVE';

    livelabelEl.textContent = S.phase === 'setup'
      ? '배치 단계'
      : S.phase === 'over' ? '전투 종료'
        : (S.mode === 'ai' && S.turn !== S.humanSide
          ? 'AI 사고 중'
          : sideName(S.turn) + ' 차례');

    livebarEl.classList.toggle('is-b', S.turn === 'B');
    livebarEl.classList.toggle('is-over', S.phase === 'over');

    /* 상태 문구 */
    if (S.phase === 'setup') {
      const who = S.mode === 'ai' ? '내 진영' : sideName(S.turn);
      statusEl.innerHTML = '<b>' + who + '</b> 배치 단계입니다. '
        + '기물을 <b>끌어서</b> 옮기거나, 두 기물을 차례로 눌러 자리를 바꾸십시오.';
    } else if (S.phase === 'over') {
      statusEl.innerHTML = S.winner
        ? '<b>' + sideName(S.winner) + '</b> 승리 — ' + escapeHtml(S.winReason) + '.'
        : '<b>무승부</b> — ' + escapeHtml(S.winReason) + '.';
    } else if (S.mode === 'ai' && S.turn !== S.humanSide) {
      statusEl.innerHTML = '<b>적 진영</b>이 수를 계산하고 있습니다.';
    } else if (selected !== null && S.board[selected]) {
      statusEl.innerHTML = '<b>' + R.pieceLabel(S.board[selected]) + '</b> 선택됨. '
        + '이동할 칸을 누르십시오.';
    } else {
      const left = R.remaining(S, S.turn);
      const name = S.mode === 'ai' ? '내 차례' : sideName(S.turn) + ' 차례';
      statusEl.innerHTML = '<b>' + name + '</b> · 잔여 병력 ' + left + ' / 40';
    }

    renderSelPrev();

    /* 버튼 — 수동 배치에서 남은 기물이 있으면 확정을 미리 막아 헛클릭을 줄인다 */
    if (S.phase === 'setup') {
      const dst = S.setupMode === 'manual' ? R.deployStatus(S, setupOwner()) : null;
      btnMain.textContent = '배치 확정';
      btnMain.disabled = !isHumanTurn() || (!!dst && !dst.complete);
      btnShuffle.disabled = !isHumanTurn();
      btnShuffle.textContent = S.setupMode === 'manual' ? '무작위 완성' : '무작위 배치';
    } else {
      btnMain.textContent = '새 게임';
      btnMain.disabled = false;
      btnShuffle.disabled = true;
      btnShuffle.textContent = '무작위 배치';
    }
    btnForfeit.disabled = S.phase !== 'play' || !isHumanTurn();
    /* 되돌리기는 전투 중·스택에 수가 있을 때만 가능하다.
       교전으로 정보가 드러난 뒤에는 스택이 비워지므로 자동으로 비활성화된다.
       **핫시트는 예외** — 패널 버튼으로는 되돌릴 수 없다. 인계가 끝난 뒤에는
       지금 화면을 보는 사람이 방금 상대가 둔 수를 승인 없이 무르게 되기 때문이다.
       핫시트의 되돌리기는 인계 화면(passUndo)에서만 제공한다. */
    if (btnUndo) {
      const canUndo = S.phase === 'play' && undoStack.length > 0
        && S.mode === 'ai' && S.turn === S.humanSide;
      btnUndo.disabled = !canUndo;
      btnUndo.title = canUndo
        ? '직전 수를 되돌립니다 (Ctrl+Z)'
        : (S.mode === 'hotseat'
          ? '2인 핫시트는 인계 화면에서만 되돌릴 수 있습니다'
          : '되돌릴 수 있는 수가 없습니다');
    }
    diffSel.disabled = S.mode !== 'ai' || S.phase !== 'setup';
    docSel.value = S.doctrine || '';
    docSel.disabled = diffSel.disabled || S.difficulty === 'novice';
    if (chkManual) chkManual.disabled = S.phase !== 'setup';
    if (chkManual) chkManual.checked = S.setupMode === 'manual';

    /* 모드 버튼 */
    modeAI.setAttribute('aria-pressed', S.mode === 'ai' ? 'true' : 'false');
    modeHot.setAttribute('aria-pressed', S.mode === 'hotseat' ? 'true' : 'false');

    if (S.phase === 'over') {
      setHint('대국이 종료되었습니다. <b>새 게임</b>으로 다시 시작할 수 있습니다.');
    } else if (S.phase === 'setup') {
      const dst = S.setupMode === 'manual' ? R.deployStatus(S, setupOwner()) : null;
      if (dst && !dst.complete) {
        setHint('직접 배치 · 예비 병력 <b>' + dst.reserve + '기</b> 남음. '
          + '트레이에서 기물을 골라 빈 칸을 누르거나, 칩을 판으로 끌어다 놓으십시오.');
      } else if (S.backLimit) {
        setHint('배치 단계 · 폭탄과 깃발은 <b>후방 2열</b> 안에서만 옮길 수 있습니다.');
      } else {
        setHint('배치 단계 · 후방 제한 <b>꺼짐</b> — 폭탄과 깃발도 어느 열로든 옮길 수 있습니다.');
      }
    } else if (selected !== null) {
      setHint('밝게 표시된 칸으로 이동할 수 있습니다. 적 기물이 있는 칸은 공격입니다.');
    } else if (S.mode === 'ai' && S.turn !== S.humanSide) {
      setHint('적 진영이 응수하고 있습니다.');
    } else {
      setHint('기물을 눌러 이동 경로를 확인하십시오. 정찰병만 직선 여러 칸을 갑니다.');
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, ch => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  function flash(idx, done) {
    flashIdx = idx;
    render();
    setTimeout(() => {
      flashIdx = null;
      render();
      if (done) done();
    }, 480);
  }

  /* ── 전투 충돌 연출 ───────────────────────────────────────────────────
     판정이 이미 확정된 뒤에만 호출된다. 이 연출이 보여 주는 것은
     "무엇이 붙었는가"가 아니라 "어디서 충돌했는가"뿐이다.

     은닉 원칙 준수 — 두 기물 모두 SG.Art.veilLarge() 단일 은폐 이미지만 쓴다.
     격퇴(수비 승)에서는 수비 기물이 판에 살아남아 은폐를 유지해야 하는데
     (rules.js applyMove 참조), 연출에 계급별 아이콘을 쓰면 그 순간
     "저 칸은 원수다"가 화면에 노출된다. 그래서 정체 대신 위치만 보여 준다.
     판정 결과 자체는 기존 전투 알림(#capture)이 은닉 규칙대로 표시한다. */
  const fxEl = $('fxLayer');
  const FX_MS = 460;
  let fxToken = 0;
  /* 연출 재생 중에는 새 입력을 받지 않는다. 연출이 끝난 뒤 판을 조작하면
     방금 사라진 기물을 기준으로 수를 두려는 오해가 생기기 때문이다. */
  let fxBusy = false;

  /* 연출이 근거로 삼는 좌표는 칸의 화면 좌표뿐이다.
     전장 보기(지도/평원)나 창 크기가 달라도 매번 다시 계산되므로 안전하다. */
  function clearFx() {
    fxToken += 1;
    fxBusy = false;
    if (fxEl) fxEl.textContent = '';
  }

  const FX_BURST = '<svg viewBox="0 0 100 100" fill="none" stroke="currentColor"'
    + ' stroke-width="3" stroke-linecap="round" aria-hidden="true" focusable="false">'
    + '<path d="M50 9v17M50 74v17M9 50h17M74 50h17"/>'
    + '<path d="M22 22l12 12M66 66l12 12M78 22L66 34M34 66L22 78"/>'
    + '<path d="M50 33l8 17-8 17-8-17z" fill="currentColor" stroke="none"/></svg>';

  function playClash(res, done) {
    const finish = () => { if (done) done(); };

    if (!fxEl || !boardframeEl || !res) { finish(); return; }
    const fromCell = cells[res.from];
    const toCell = cells[res.to];
    if (!fromCell || !toCell) { finish(); return; }

    const token = ++fxToken;
    fxEl.textContent = '';

    /* 칸 좌표를 boardframe 패딩 박스 기준으로 환산한다 */
    const fb = boardframeEl.getBoundingClientRect();
    const a = fromCell.getBoundingClientRect();
    const b = toCell.getBoundingClientRect();
    const ax = a.left - fb.left + a.width / 2;
    const ay = a.top - fb.top + a.height / 2;
    const cx = b.left - fb.left + b.width / 2;
    const cy = b.top - fb.top + b.height / 2;

    /* 판정별 색 분기 — 포획(win) / 격퇴(lose) / 교환(trade) */
    const o = res.outcome || {};
    let tone = 'trade';
    if (o.code === 'flag' || o.winner === 'att') tone = 'win';
    else if (o.winner === 'def') tone = 'lose';

    const clash = document.createElement('div');
    clash.className = 'clash ' + tone;
    clash.style.setProperty('--fx', Math.round(Math.max(b.width, 40) * 2.6) + 'px');
    clash.style.left = cx + 'px';
    clash.style.top = cy + 'px';

    /* 두 실루엣 — 각자 칸에서 충돌점 쪽으로 접근하다 소멸 */
    const art = SG.Art ? (SG.Art.veilLarge ? SG.Art.veilLarge() : SG.Art.concealed()) : '';
    const dx = cx - ax;
    const dy = cy - ay;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const reach = Math.min(len * 0.36, b.width * 0.85);
    const ux = (dx / len) * reach;
    const uy = (dy / len) * reach;

    const unit = (x, y, tx, ty) => {
      const u = document.createElement('div');
      u.className = 'unit';
      u.style.left = x + 'px';
      u.style.top = y + 'px';
      u.style.setProperty('--tx', (tx).toFixed(1) + 'px');
      u.style.setProperty('--ty', (ty).toFixed(1) + 'px');
      u.innerHTML = art;
      return u;
    };

    clash.appendChild(unit(ax, ay, ux, uy));
    clash.appendChild(unit(cx, cy, -ux, -uy));

    const ring1 = document.createElement('div');
    ring1.className = 'ring';
    const ring2 = document.createElement('div');
    ring2.className = 'ring b';

    const burst = document.createElement('div');
    burst.className = 'burst';
    burst.innerHTML = FX_BURST;

    clash.append(ring1, ring2, burst);
    fxEl.appendChild(clash);

    /* 정리 시점은 animationend가 아니라 타이머로 잡는다.
       prefers-reduced-motion에서 CSS가 모든 animation을 끄므로
       animationend에 의존하면 연출이 영원히 남아 입력을 막는다. */
    fxBusy = true;
    window.setTimeout(() => {
      if (token !== fxToken) return;
      fxEl.textContent = '';
      fxBusy = false;
      showReveal(res, cx, cy);
      finish();
    }, FX_MS);
  }

  /* 교전 결과 공개 — 판을 떠난(=제거된) 기물만 큰 그림과 번호로 보여 준다.
     생존 기물은 은폐를 유지하므로 절대 넣지 않는다. 입력을 막지 않으며 스스로 사라진다. */
  const REVEAL_MS = 3000;
  let revealTimer = 0;
  function showReveal(res, cx, cy) {
    if (!SG.Art || !SG.Art.large || !lastCap) return;
    if (!lastCap.att || !lastCap.def) return;

    const box = document.createElement('div');
    box.className = 'reveal';
    box.setAttribute('aria-hidden', 'true');
    const w = boardframeEl.clientWidth;
    box.style.left = Math.max(100, Math.min(w - 100, cx)) + 'px';
    box.style.top = cy + 'px';

    /* 공격 측(왼쪽) → 방어 측(오른쪽). 제거된 기물만 그림을 보여 주고,
       생존 기물은 은폐 그림 한 장과 "정체 비공개"만 둔다(정보 은닉). */
    const card = (p, died, role) => {
      const rv = document.createElement('div');
      rv.className = 'rv ' + (p.owner === 'A' ? 'a' : 'b') + (died ? '' : ' alive');
      const art = died ? SG.Art.large(p) : (SG.Art.veilLarge ? SG.Art.veilLarge() : '');
      /* 생존한 상대 기물에는 판 위 배지(◆>N)와 같은 하한 문구만 덧붙인다 */
      const hint = (!died && !revealAll && p.owner !== viewer() && !p.known && p.intel) ? R.intelTitle(p.intel) : '';
      rv.innerHTML = '<span class="rvrole">' + escapeHtml(sideName(p.owner)) + ' · ' + role + '</span>'
        + '<span class="rvart">' + art + '</span>'
        + '<b>' + (died ? escapeHtml(R.pieceLabel(p)) : '정체 비공개') + '</b>'
        + '<span class="rvst">' + (died ? '제거됨' : '생존') + '</span>'
        + (hint ? '<span class="rvhint">' + escapeHtml(hint) + '</span>' : '');
      return rv;
    };
    box.appendChild(card(lastCap.att, !!res.attDied, '공격'));
    const vs = document.createElement('span');
    vs.className = 'rvvs';
    vs.textContent = '→';
    box.appendChild(vs);
    box.appendChild(card(lastCap.def, !!res.defDied, '방어'));
    fxEl.appendChild(box);
    clearTimeout(revealTimer);
    revealTimer = window.setTimeout(() => { if (box.parentNode) box.remove(); }, REVEAL_MS);
  }

  /* ── 입력 ───────────────────────────────────────────────────────────── */
  /* 배치 단계의 주인 — AI 모드에서는 사람 진영, 핫시트에서는 현재 차례 */
  function setupOwner() { return S.mode === 'ai' ? S.humanSide : S.turn; }

  /* 자기 기물끼리 자리 교환. 클릭과 드래그가 같은 규칙 함수를 쓴다.
     거부 사유는 규칙 엔진(swapPieces)이 돌려주는 문구를 그대로 보여 준다. */
  /* ── 배치 조작 공통 ────────────────────────────────────────────────────
     판 위 기물(교환·이동)과 예비 병력(신규 배치)이 같은 드롭 경로를 쓴다.
     규칙 판정은 전부 엔진이 하고, 여기서는 어떤 엔진 함수를 부를지만 고른다. */
  const trayTagOf = p => R.tag(p.kind, p.rank);

  function reserveList(owner, tag) {
    const all = R.reserveOf(S, owner);
    return tag ? all.filter(p => trayTagOf(p) === tag) : all;
  }

  function tryDrop(from, to, source, tag) {
    const owner = setupOwner();

    /* 예비 병력 → 판 */
    if (source === 'tray') {
      const list = reserveList(owner, tag);
      if (!list.length) {
        setHint('<span class="warn">예비 병력에 남은 기물이 없습니다.</span>');
        return false;
      }
      const res = R.deployPlace(S, owner, list[0].id, to);
      if (!res.ok) {
        setHint('<span class="warn">' + escapeHtml(res.msg) + '</span>');
        return false;
      }
      /* 같은 종류가 더 남아 있으면 선택을 유지해 연속 배치를 돕는다 */
      if (!reserveList(owner, tag).length) trayPick = null;
      selected = null;
      render();
      persist();
      const st = R.deployStatus(S, owner);
      setHint('<b>' + R.pieceLabel(res.piece) + '</b> 배치 · 남은 예비 병력 <b>'
        + st.reserve + '기</b>' + (st.complete ? ' — <b>배치 확정</b>할 수 있습니다.' : ''));
      return true;
    }

    /* 판 → 판: 빈 칸이면 이동, 내 기물이면 교환 */
    if (from === null || from === to) return false;
    const target = S.board[to];
    const res = target
      ? R.swapPieces(S, owner, from, to)
      : R.deployMove(S, owner, from, to);
    if (!res.ok) {
      setHint('<span class="warn">' + escapeHtml(res.msg) + '</span>');
      return false;
    }

    selected = null;
    render();
    persist();
    setHint(target
      ? '기물 위치를 바꿨습니다. 계속 끌어 옮기거나 <b>배치 확정</b>을 누르십시오.'
      : '기물을 빈 칸으로 옮겼습니다.');
    return true;
  }

  /* ── 드래그 처리 ────────────────────────────────────────────────────
     pointerdown → (임계값 초과 이동) → dragstart → pointerup에서 드롭 판정.
     setPointerCapture를 쓰지 않고 window에 리스너를 두는 이유: 판 밖으로
     나가서 놓는 경우까지 확실히 잡아 정리해야 하기 때문이다. */
  function onPointerDown(e, i) {
    if (S.phase !== 'setup' || pendingPass || !isHumanTurn()) return;
    if (e.button !== undefined && e.button !== 0) return;   // 좌클릭·단일 터치만
    if (R.LAKES.has(i)) return;

    const p = S.board[i];
    /* 자기 기물만 끌 수 있다 — 빈 칸이나 상대 기물에서 시작하면 무시 */
    if (!p || p.owner !== setupOwner()) return;

    drag = {
      source: 'board', from: i, tag: null, ptrId: e.pointerId,
      startX: e.clientX, startY: e.clientY,
      grabX: e.clientX, grabY: e.clientY,
      started: false, ghost: null, hl: null
    };
  }

  /* 예비 병력 트레이에서 끌기 시작 */
  function onTrayPointerDown(e, tag) {
    if (S.phase !== 'setup' || pendingPass || !isHumanTurn()) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (!reserveList(setupOwner(), tag).length) return;

    drag = {
      source: 'tray', from: null, tag: tag, ptrId: e.pointerId,
      startX: e.clientX, startY: e.clientY,
      grabX: e.clientX, grabY: e.clientY,
      started: false, ghost: null, hl: null
    };
  }

  /* 지금 끌고 있는 기물 — 판 위 기물이거나 예비 병력의 대표 한 기 */
  function draggedPiece() {
    if (!drag) return null;
    if (drag.source === 'tray') return reserveList(setupOwner(), drag.tag)[0] || null;
    return S.board[drag.from];
  }

  function beginDrag() {
    if (!drag || drag.started) return;
    drag.started = true;

    const owner = setupOwner();
    const p = draggedPiece();
    if (!p) { endDrag(false); return; }

    /* 판 위에 겹쳐 보이는 고스터 — 실제 이동은 drop에서 한 번만 한다 */
    const ghost = document.createElement('div');
    ghost.className = 'piece ghost ' + p.owner.toLowerCase() + ' own';
    const art = document.createElement('span');
    art.className = 'art';
    if (SG.Art && SG.Art.has(p)) art.innerHTML = SG.Art.forPiece(p);
    else art.textContent = R.pieceGlyph(p);
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = R.pieceLabel(p);
    ghost.append(art, nm);
    document.body.appendChild(ghost);
    drag.ghost = ghost;

    /* 원래 칸은 '들어 올림' 표시 */
    if (drag.from !== null && cells[drag.from]) cells[drag.from].classList.add('dragging');

    /* 놓을 수 있는 칸을 밝힌다 — 판정은 엔진(canSitAt)과 동일한 기준을 쓴다 */
    drag.hl = [];
    for (let k = 0; k < S.board.length; k++) {
      const q = S.board[k];
      let ok = false;
      if (drag.source === 'tray') {
        ok = !q && R.canSitAt(S, owner, p, k);
      } else if (k !== drag.from) {
        if (q && q.owner === owner) ok = true;
        else if (!q && R.canSitAt(S, owner, p, k)) ok = true;
      }
      if (ok && cells[k]) {
        cells[k].classList.add('dropok');
        drag.hl.push(cells[k]);
      }
    }
    moveGhost();
  }

  function moveGhost() {
    if (!drag || !drag.ghost) return;
    /* 트레이에서 끌 때는 판 칸 크기를 빌려 온다 */
    const ref = (drag.from !== null && cells[drag.from]) ? cells[drag.from] : cells[94];
    const w = ref ? ref.getBoundingClientRect().width : 40;
    drag.ghost.style.width = w + 'px';
    drag.ghost.style.height = w + 'px';
    drag.ghost.style.left = (drag.grabX - w / 2) + 'px';
    drag.ghost.style.top = (drag.grabY - w / 2) + 'px';
  }

  function cellAtPoint(x, y) {
    /* 고스터가 커서를 따라오므로 elementFromPoint는 고스터를 집을 수 있다.
       그래서 고스터는 CSS에서 pointer-events:none 으로 둔다. */
    const el = document.elementFromPoint(x, y);
    const cell = el && el.closest ? el.closest('.cell') : null;
    if (!cell || !cell.dataset.idx) return null;
    const idx = Number(cell.dataset.idx);
    return R.LAKES.has(idx) ? null : idx;
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.ptrId) return;

    drag.grabX = e.clientX;
    drag.grabY = e.clientY;

    if (!drag.started) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      beginDrag();
      if (!drag || !drag.started) return;
    }

    /* 기본 동작 차단 — 터치에서 화면이 스크롤되지 않게 한다 */
    if (e.cancelable) e.preventDefault();
    moveGhost();
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.ptrId) return;

    const wasDragging = drag.started;
    const source = drag.source;
    const from = drag.from;
    const tag = drag.tag;
    const to = (wasDragging && e.type === 'pointerup') ? cellAtPoint(e.clientX, e.clientY) : null;

    endDrag(wasDragging);

    if (!wasDragging) return;      // 임계값 미만 = 일반 클릭 → onCell이 처리

    /* 드래그였으므로 뒤따르는 click을 무시한다 */
    suppressClickUntil = Date.now() + 350;

    if (to === null) {
      setHint('판 밖에 놓았습니다. 판 위 칸으로 끌어다 놓으십시오.');
      return;
    }
    if (source === 'board' && to === from) {
      setHint('같은 칸이라 위치를 바꾸지 않았습니다.');
      return;
    }

    tryDrop(from, to, source, tag);
  }

  function endDrag(wasDragging) {
    if (!drag) return;
    if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
    if (drag.from !== null && cells[drag.from]) cells[drag.from].classList.remove('dragging');
    if (drag.hl) for (const c of drag.hl) c.classList.remove('dropok');
    drag = null;
    if (wasDragging) render();
  }

  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', e => {
    if (drag && e.pointerId === drag.ptrId) endDrag(true);
  });

  /* ── 키보드 탐색 (roving tabindex) ─────────────────────────────────────
     보드는 92개 버튼(호수 8칸 제외)이다. 모든 칸이 Tab 정지점이면 키보드만으로
     판을 가로지르는 데 수십 번의 Tab 이 필요하다. 그래서 Tab 정지점은 보드 전체에
     하나만 두고(focusIdx), 칸 사이 이동은 방향키로 처리한다(ARIA grid 패턴).
     Enter·Space 는 <button> 기본 동작이라 기존 onCell() 이 그대로 호출된다. */

  const NAV_DIR = {
    ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1]
  };

  /* focusIdx 를 DOM 포커스·tabIndex 와 함께 동기화한다 */
  function setFocusIdx(idx, moveDomFocus) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= R.N * R.N) return false;
    if (R.LAKES.has(idx) || !cells[idx]) return false;

    focusIdx = idx;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c || R.LAKES.has(i)) continue;
      c.tabIndex = (i === idx) ? 0 : -1;
    }
    if (moveDomFocus) cells[idx].focus();
    return true;
  }

  /* 방향 이동 — 호수는 건너뛴다.
     막아 버리면 2×2 호수 너머 칸에 키보드로 도달할 수 없다. */
  function moveFocus(from, dr, dc) {
    let r = R.rowOf(from), c = R.colOf(from);
    for (let step = 0; step < R.N; step++) {
      r += dr; c += dc;
      if (r < 0 || r >= R.N || c < 0 || c >= R.N) return;  // 경계 밖: 제자리
      const idx = r * R.N + c;
      if (R.LAKES.has(idx)) continue;                      // 호수: 통과
      setFocusIdx(idx, true);
      return;
    }
  }

  /* 같은 행의 처음/끝 칸 (Home·End) */
  function focusRowEdge(from, toEnd) {
    const r = R.rowOf(from);
    const open = [];
    for (let c = 0; c < R.N; c++) {
      const idx = r * R.N + c;
      if (!R.LAKES.has(idx)) open.push(idx);
    }
    if (!open.length) return;
    setFocusIdx(toEnd ? open[open.length - 1] : open[0], true);
  }

  boardEl.addEventListener('keydown', e => {
    /* 브라우저·OS 단축키는 건드리지 않는다 */
    if (e.altKey || e.metaKey) return;

    const t = e.target;
    const cell = t && t.closest ? t.closest('.cell') : null;
    if (!cell || !cell.dataset.idx) return;
    const cur = Number(cell.dataset.idx);
    if (R.LAKES.has(cur)) return;

    const dir = NAV_DIR[e.key];
    if (dir) {
      e.preventDefault();               // 방향키로 페이지가 스크롤되지 않게
      moveFocus(cur, dir[0], dir[1]);
      return;
    }

    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      focusRowEdge(cur, e.key === 'End');
    }
  });

  /* 포커스가 다른 경로로 들어와도 tabIndex 를 따라오게 한다.
     마우스로 칸을 누르면 그 칸이 DOM 포커스를 갖지만 tabIndex 는 -1 로 남아,
     이후 Tab 으로 보드를 떠났다 돌아오면 엉뚱한 칸이 정지점이 된다. */
  boardEl.addEventListener('focusin', e => {
    const cell = e.target && e.target.closest ? e.target.closest('.cell') : null;
    if (!cell || !cell.dataset.idx) return;
    const idx = Number(cell.dataset.idx);
    if (R.LAKES.has(idx) || idx === focusIdx) return;
    setFocusIdx(idx, false);   // DOM 포커스는 이미 그 칸에 있다
  });

  function onCell(i) {
    /* 드래그를 마친 직후 브라우저가 보내는 click은 무시한다.
       그러지 않으면 방금 옮긴 기물이 이어서 '선택'되어 오해를 부른다. */
    if (Date.now() < suppressClickUntil) return;
    if (S.phase === 'over' || pendingPass) return;
    /* 충돌 연출이 재생 중이면 입력을 받지 않는다 — 방금 제거된 기물을
       기준으로 수를 두려는 오해를 막는다. */
    if (fxBusy) return;
    if (R.LAKES.has(i)) return;
    /* 칸을 활성화하면 그 칸을 Tab 정지점으로 삼는다.
       focusin 만으로는 부족하다 — 마우스 클릭 시 브라우저가 버튼에 포커스를
       주지 않는 경우(Safari)와 프로그램적 클릭에서는 focusin 이 오지 않아,
       이후 Tab 으로 보드에 돌아오면 직전 위치가 아닌 옛 칸에 멈춘다. */
    if (i !== focusIdx) setFocusIdx(i, false);
    if (!isHumanTurn()) return;

    const p = S.board[i];

    /* 배치 단계 */
    if (S.phase === 'setup') {
      const owner = setupOwner();

      /* 트레이에서 기물을 골라 둔 상태 → 이 칸에 내려놓기.
         이미 기물이 있는 칸은 거부하고, 호수·진영·후방 제한은 엔진이 판정한다. */
      if (trayPick) {
        if (p && p.owner === owner) {
          setHint('<span class="warn">이미 기물이 있는 칸입니다. 빈 칸을 고르십시오.</span>');
          return;
        }
        tryDrop(null, i, 'tray', trayPick);
        return;
      }

      if (!p || p.owner !== owner) {
        selected = null;
        render();
        return;
      }

      if (selected === null) {
        selected = i;
        render();
        return;
      }

      if (selected === i) {
        selected = null;
        render();
        return;
      }

      tryDrop(selected, i, 'board', null);
      return;
    }

    /* 전투 단계 */
    if (selected === null) {
      if (!p || p.owner !== S.turn) return;
      if (p.kind !== 'rank') {
        setHint('<span class="warn">폭탄과 깃발은 이동할 수 없습니다.</span>');
        return;
      }
      selected = i;
      render();
      return;
    }

    if (i === selected) {
      selected = null;
      render();
      return;
    }

    if (p && p.owner === S.turn) {
      selected = p.kind === 'rank' ? i : null;
      render();
      return;
    }

    const mover = S.turn;
    /* applyMove가 판을 변형하므로 기물 참조를 먼저 확보한다 */
    const attPiece = S.board[selected];
    const defPiece = S.board[i];
    /* 수를 두기 직전 상태를 스냅샷으로 남긴다 (되돌리기용) */
    pushUndo();
    const res = R.applyMove(S, selected, i);
    if (!res.ok) {
      undoStack.pop();               // 실제로 두지 않았으므로 스냅샷을 되돌린다
      setHint('<span class="warn">' + escapeHtml(res.msg) + '</span>');
      return;
    }

    noteCapture(attPiece, defPiece, res);

    selected = null;
    persist();
    afterMove(res, mover);
  }

  function afterMove(res, mover) {
    /* 핫시트: 차례는 이미 넘어갔지만 패스 화면이 뜨기 전까지는
       방금 둔 사람의 시점을 유지한다(상대 기물 노출·화면 번쩍임 방지). */
    if (S.mode === 'hotseat') viewOverride = mover;

    /* 연출보다 먼저 판을 확정 상태로 그린다.
       순서를 뒤집으면 제거된 기물이 제자리에 남은 채로 충돌 연출이 겹친다. */
    render();
    /* 낭독은 판이 확정된 뒤 한 건만 보낸다 */
    announceLastLog();

    const proceed = () => {
      if (S.phase === 'over') {
        persist();
        showWin();
        return;
      }

      const target = res.flashTo !== null ? res.flashTo : res.to;
      flash(target, () => {
        if (S.mode === 'hotseat') {
          openPass();
        } else {
          scheduleAI();
        }
      });
    };

    /* 교전이면 충돌 연출을 먼저 재생한다. 이동수는 연출 없이 바로 넘긴다. */
    if (res.attack) playClash(res, proceed);
    else proceed();
  }

  /* ── AI 차례 ────────────────────────────────────────────────────────── */
  function scheduleAI() {
    if (S.mode !== 'ai' || S.phase !== 'play') return;
    if (S.turn === S.humanSide) return;
    if (pendingPass) return;

    /* 토큰을 갱신해 이전에 예약된 콜백을 무효화한다 (중복 수 방지) */
    const token = ++aiToken;
    const delay = 380 + Math.random() * 260;

    setTimeout(() => {
      if (token !== aiToken) return;
      if (S.mode !== 'ai' || S.phase !== 'play') return;
      if (S.turn === S.humanSide) return;

      const mv = AI.chooseMove(S, S.turn, S.difficulty, S.doctrine);
      if (!mv) {
        R.forfeit(S, S.turn);
        render();
        persist();
        showWin();
        return;
      }

      /* applyMove 전에 기물 참조를 확보한다 (교체 후에는 판이 바뀐다) */
      const aiAtt = S.board[mv.from];
      const aiDef = S.board[mv.to];
      pushUndo();                    // AI 수도 되돌리기 대상이다
      const res = R.applyMove(S, mv.from, mv.to);
      if (!res.ok) {
        undoStack.pop();
        /* 엔진이 거부하면 무한 대기를 피하기 위해 항복 처리 */
        R.forfeit(S, S.turn);
        render();
        persist();
        showWin();
        return;
      }

      noteCapture(aiAtt, aiDef, res);

      persist();
      /* 사람 수와 같은 순서를 지킨다 — 판을 확정 상태로 먼저 그리고,
         교전일 때만 충돌 연출을 재생한 뒤 flash·다음 차례로 넘어간다. */
      render();
      /* AI 수기도 한 건만 낭독한다 — 탐색 없이도 무슨 일이 일어났는지 알 수 있어야 한다 */
      announceLastLog();

      if (S.phase === 'over') {
        if (res.attack) playClash(res, showWin);
        else showWin();
        return;
      }

      const target = res.flashTo !== null ? res.flashTo : res.to;
      const next = () => flash(target);

      if (res.attack) playClash(res, next);
      else next();
    }, delay);
  }

  /* ── 오버레이 ───────────────────────────────────────────────────────── */
  function openPass() {
    if (S.mode !== 'hotseat') return;
    if (revealAll) return;

    pendingPass = true;
    passFlagEl.className = 'sideflag ' + S.turn.toLowerCase();
    passTitleEl.textContent = sideName(S.turn) + ' 차례';
    passBodyEl.textContent = S.phase === 'setup'
      ? '배치를 마쳤습니다. 화면을 상대에게 넘긴 뒤 아래를 누르십시오.'
      : '화면을 상대에게 넘긴 뒤 아래를 누르십시오. 상대 병력의 정체는 계속 숨겨집니다.';
    passEl.classList.add('on');
    if (passUndoBtn) passUndoBtn.hidden = !canUndoNow();
    passBtn.focus();
  }

  /* 인계 화면에서 되돌리기를 내밀 수 있는가.
     스택이 있고, 전투 중이며, 교전으로 지식이 늘지 않는 경우에만 노출한다.
     (버튼을 띄웠는데 눌렀을 때 거부되는 상황을 만들지 않는다.) */
  function canUndoNow() {
    if (S.phase !== 'play' || !undoStack.length) return false;
    const target = undoStack[undoStack.length - 1];
    return !R.undoLeaksInfo(target, S);
  }

  function closePass() {
    passEl.classList.remove('on');
    pendingPass = false;
    /* 인계 완료 — 이제 새 차례의 시점으로 그린다 */
    viewOverride = null;
    render();
  }

  function showWin() {
    const isDraw = !S.winner;
    winEyebrowEl.textContent = isDraw
      ? 'Stalemate · 무승부'
      : S.winReason === '깃발 점령'
        ? 'Flag captured · 깃발 점령'
        : 'Engagement closed · 전투 종료';
    winTitleEl.textContent = isDraw ? '무승부' : sideName(S.winner) + ' 승리';
    winSubEl.textContent = S.winReason + ' · ' + S.plies + '수';
    winEl.classList.add('on');
    winBtn.focus();
  }

  function hideWin() {
    winEl.classList.remove('on');
  }

  /* ── 게임 시작 ──────────────────────────────────────────────────────── */
  function startGame(mode) {
    const m = mode || S.mode;
    aiToken += 1;
    hideWin();
    passEl.classList.remove('on');
    pendingPass = false;
    selected = null;
    flashIdx = null;
    revealAll = false;
    chkReveal.checked = false;
    trayPick = null;
    clearCapture();
    /* 이전 대국의 충돌 연출이 남아 있으면 새 배치를 가린다 */
    clearFx();
    /* 새 대국 — 이전 대국의 되돌리기 스냅샷은 의미가 없다.
       남겨 두면 다른 판의 국면으로 복원될 수 있으므로 반드시 비운다. */
    undoStack.length = 0;

    S = R.newState({
      mode: m,
      humanSide: 'A',
      difficulty: diffSel.value,
      doctrine: docSel.value || null,
      backLimit: chkBackLimit ? chkBackLimit.checked : true
    });

    R.placeDeployment(S, 'A');
    if (m === 'ai') AI.placeDeployment(S, 'B');
    else R.placeDeployment(S, 'B');

    /* 직접 배치가 켜져 있으면 새 게임도 수동으로 시작한다.
       사람이 배치하는 진영만 예비 병력으로 되돌린다(AI·상대 진영은 자동 유지). */
    if (chkManual && chkManual.checked) {
      R.deployStart(S, m === 'ai' ? S.humanSide : 'A');
    }

    render();
    persist();
    setHint(S.setupMode === 'manual'
      ? '직접 배치 — 예비 병력 <b>40기</b>가 트레이에 있습니다. 기물을 골라 빈 칸에 놓으십시오.'
      : '배치 단계입니다. 기물을 <b>끌어다 놓아</b> 자리를 바꾸거나, 두 기물을 차례로 누르십시오.');
  }

  /* ── 이벤트 연결 ────────────────────────────────────────────────────── */
  btnMain.addEventListener('click', () => {
    if (S.phase !== 'setup') {
      startGame();
      return;
    }
    if (!isHumanTurn()) return;

    R.confirmSetup(S);

    /* AI 모드는 상대 배치를 자동 확정 */
    if (S.mode === 'ai' && S.phase === 'setup' && S.turn !== S.humanSide) {
      R.confirmSetup(S);
    }

    selected = null;
    render();
    persist();

    if (S.phase === 'play') {
      setHint('전투 개시. 기물을 눌러 이동하십시오.');
      if (S.mode === 'ai' && S.turn !== S.humanSide) scheduleAI();
      else if (S.mode === 'hotseat') openPass();
    } else {
      openPass();
    }
  });

  btnShuffle.addEventListener('click', () => {
    if (S.phase !== 'setup' || !isHumanTurn()) return;
    const owner = setupOwner();
    /* 수동 배치 중이면 예비 병력까지 포함해 40기를 다시 뽑는다(미완성 상태 해소용) */
    if (S.setupMode === 'manual') R.deployRandom(S, owner);
    else R.placeDeployment(S, owner);
    selected = null;
    trayPick = null;
    render();
    persist();
    setHint('무작위로 재배치했습니다. 만족하면 <b>배치 확정</b>을 누르십시오.');
  });

  /* 예비 병력 전부 수거 */
  if (trayAllBtn) {
    trayAllBtn.addEventListener('click', () => {
      if (S.phase !== 'setup' || !isHumanTurn()) return;
      R.deployRecallAll(S, setupOwner());
      selected = null;
      trayPick = null;
      render();
      persist();
      setHint('판 위 기물을 모두 예비 병력으로 수거했습니다.');
    });
  }

  /* 기물 직접 배치 토글 — 켜면 40기가 예비 병력으로 돌아온다 */
  if (chkManual) {
    chkManual.addEventListener('change', e => {
      if (S.phase !== 'setup') { e.target.checked = S.setupMode === 'manual'; return; }
      /* 핫시트에서 상대 배치를 덮어쓰지 않도록 현재 배치 주인에게만 적용한다 */
      if (!isHumanTurn()) { e.target.checked = S.setupMode === 'manual'; return; }

      const owner = setupOwner();
      if (e.target.checked) {
        R.deployStart(S, owner);
        setHint('직접 배치 — 예비 병력 <b>40기</b>가 트레이에 있습니다. '
          + '기물을 골라 빈 칸에 놓으십시오.');
      } else {
        R.deployRandom(S, owner);
        setHint('자동 배치로 전환했습니다. 교환·이동으로만 조정할 수 있습니다.');
      }
      selected = null;
      trayPick = null;
      render();
      persist();
    });
  }

  btnForfeit.addEventListener('click', () => {
    if (S.phase !== 'play' || !isHumanTurn()) return;
    const side = S.mode === 'ai' ? S.humanSide : S.turn;
    R.forfeit(S, side);
    selected = null;
    render();
    persist();
    showWin();
  });

  /* 수 되돌리기 — 버튼과 Ctrl+Z 가 같은 경로를 쓴다 */
  if (btnUndo) {
    btnUndo.addEventListener('click', () => { doUndo(); });
  }

  passBtn.addEventListener('click', closePass);

  /* 인계 화면의 되돌리기 — 핫시트에서 허용되는 유일한 경로다.
     되돌리면 인계 자체가 취소되므로 오버레이는 doUndo() 안에서 닫힌다. */
  if (passUndoBtn) {
    passUndoBtn.addEventListener('click', () => { doUndo(); });
  }

  winBtn.addEventListener('click', () => {
    hideWin();
    startGame();
  });

  chkReveal.addEventListener('change', e => {
    revealAll = e.target.checked;
    if (revealAll && pendingPass) {
      passEl.classList.remove('on');
      pendingPass = false;
    }
    render();
    if (!revealAll && S.mode === 'hotseat' && S.phase !== 'over') openPass();
  });

  diffSel.addEventListener('change', () => {
    S.difficulty = diffSel.value;
    docSel.disabled = S.difficulty === 'novice';
    persist();
  });
  docSel.addEventListener('change', () => {
    S.doctrine = docSel.value || null;
    persist();
  });

  /* 후방 2열 제한 토글 — 배치 단계에서만 의미가 있으므로 즉시 재배치 */
  if (chkBackLimit) {
    chkBackLimit.addEventListener('change', e => {
      S.backLimit = e.target.checked;
      if (S.phase === 'setup') {
        /* 규칙이 바뀌면 현재 배치가 위반일 수 있으므로 양측을 다시 뽑는다 */
        R.placeDeployment(S, 'A');
        if (S.mode === 'ai') AI.placeDeployment(S, 'B');
        else R.placeDeployment(S, 'B');
        selected = null;
      }
      render();
      persist();
      setHint(S.backLimit
        ? '후방 제한 <b>켜짐</b> — 폭탄·깃발은 후방 2열 안에서만 배치·교환할 수 있습니다.'
        : '후방 제한 <b>꺼짐</b> — 폭탄·깃발을 진영 4열 어디든 배치할 수 있습니다.');
    });
  }

  modeAI.addEventListener('click', () => {
    if (S.mode === 'ai' && S.phase !== 'over') return;
    startGame('ai');
  });

  modeHot.addEventListener('click', () => {
    if (S.mode === 'hotseat' && S.phase !== 'over') return;
    startGame('hotseat');
  });

  /* ── UI 실측 점검 ───────────────────────────────────────────────────── */
  const runUiCheckBtn = $('runUiCheck');
  const uiOutEl = $('uiOut');

  if (runUiCheckBtn && uiOutEl) {
    runUiCheckBtn.addEventListener('click', () => {
      let report;
      try {
        report = SG.UICheck.run();
      } catch (err) {
        uiOutEl.textContent = '';
        const p = document.createElement('p');
        p.className = 'row no';
        p.textContent = '측정 실패: ' + (err && err.message ? err.message : String(err));
        uiOutEl.appendChild(p);
        return;
      }
      renderUiCheck(report);
    });
  }

  function renderUiCheck(report) {
    uiOutEl.textContent = '';

    /* 요약 */
    const sum = document.createElement('p');
    sum.className = 'summary';
    const total = document.createElement('span');
    total.textContent = '항목 ' + report.total + '개 · 화면 '
      + report.viewport.w + '×' + report.viewport.h;
    const verdict = document.createElement('span');
    verdict.className = report.ok ? 'pass' : 'fail';
    verdict.textContent = report.ok ? '기준 충족' : '확인 필요 ' + report.findings.length + '건';
    sum.append(total, verdict);
    uiOutEl.appendChild(sum);

    /* 점검 항목 */
    for (const c of report.checks) {
      const row = document.createElement('p');
      row.className = 'row ' + (c.ok ? 'ok' : 'no');
      const mk = document.createElement('span');
      mk.className = 'mk';
      mk.textContent = c.ok ? '✓' : '✕';
      const name = document.createElement('span');
      name.textContent = c.name;
      const detail = document.createElement('span');
      detail.className = 'detail';
      detail.textContent = ' — ' + c.detail;
      row.append(mk, name, detail);
      uiOutEl.appendChild(row);
    }

    /* 대비율 표 */
    const head = document.createElement('p');
    head.className = 'group';
    head.textContent = '대비율 상세 (WCAG AA)';
    uiOutEl.appendChild(head);

    for (const r of report.contrast) {
      const row = document.createElement('p');
      if (r.missing) {
        row.className = 'row';
        row.textContent = r.label + ' — 요소 없음';
      } else {
        row.className = 'row ' + (r.pass ? 'ok' : 'no');
        const mk = document.createElement('span');
        mk.className = 'mk';
        mk.textContent = r.pass ? '✓' : '✕';
        const name = document.createElement('span');
        name.textContent = r.label;
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = ' — ' + r.ratio.toFixed(2) + ':1 / 기준 '
          + r.need + ':1 · ' + r.size.toFixed(0) + 'px';
        row.append(mk, name, detail);
      }
      uiOutEl.appendChild(row);
    }

    /* 경고 */
    if (report.warnings.length) {
      const gh = document.createElement('p');
      gh.className = 'group';
      gh.textContent = '참고';
      uiOutEl.appendChild(gh);
      for (const w of report.warnings) {
        const row = document.createElement('p');
        row.className = 'row';
        row.textContent = '· ' + w;
        uiOutEl.appendChild(row);
      }
    }
  }

  /* 선택한 기물의 미리보기 — 정체가 보이는 기물(내 기물·공개된 적)만 만든다.
     선택이 풀리거나 은폐 기물이면 DOM 에서 지운다. */
  function renderSelPrev() {
    const box = $('selPrev');
    if (!box) return;
    const p = selected !== null ? S.board[selected] : null;
    const show = !!p && S.phase !== 'over' && (revealAll || p.owner === viewer() || p.known);
    if (!show || !SG.Art || !SG.Art.large) { box.hidden = true; box.textContent = ''; return; }
    box.hidden = false;
    box.innerHTML = '<span class="spart">' + SG.Art.large(p) + '</span>'
      + '<span class="sptx"><b>' + escapeHtml(R.pieceLabel(p)) + '</b>'
      + (p.kind === 'rank' ? ' <i>계급 ' + p.rank + '</i>' : '')
      + '<small>' + escapeHtml(abilityText(p)) + '</small>'
      + '<button type="button" class="splink" id="selMore">자세히</button></span>';
    $('selMore').addEventListener('click', () => openCard(selected));
  }

  /* ── 기물 정보 카드 ───────────────────────────────────────────────────
     보드의 기물을 길게 누르거나(우클릭, 칸에서 I 키) 연다.
     보이는 정보만 쓴다: 정체가 드러난 기물(내 기물·공개된 적)은 큰 그림과 능력을,
     은폐 기물은 은폐 그림 한 장과 "정체 미확인"만 보여 준다.
     은폐 기물의 계급 이미지·번호·설명은 만들지 않는다(정보 은닉). */
  const pcardEl = $('pcard');
  const pcardClose = $('pcardClose');
  let cardFocus = null;

  function abilityText(p) {
    if (p.kind === 'flag') return '움직일 수 없다. 이 기물을 점령하면 즉시 승리한다.';
    if (p.kind === 'bomb') return '움직일 수 없다. 공격한 기물은 제거된다. 공병(3)만 해체할 수 있다.';
    if (p.rank === 10) return '가장 강하다. 다만 첩보(1)가 먼저 공격하면 진다.';
    if (p.rank === 3) return '폭탄을 해체할 수 있는 유일한 기물. 그 밖에는 계급이 높은 쪽이 이긴다.';
    if (p.rank === 2) return '직선으로 여러 칸을 움직일 수 있다. 전투는 계급이 높은 쪽이 이긴다.';
    if (p.rank === 1) return '가장 약하지만, 원수(10)를 먼저 공격하면 이긴다. 방어하면 진다.';
    return '한 칸씩 움직인다. 계급이 높은 쪽이 이기고, 같으면 둘 다 제거된다.';
  }

  function openCard(i) {
    const p = S.board[i];
    if (!p || !pcardEl) return;
    const show = revealAll || p.owner === viewer() || p.known;
    $('pcardSide').textContent = sideName(p.owner);
    const art = $('pcardArt');
    if (show) {
      art.innerHTML = SG.Art ? SG.Art.large(p) : '';
      $('pcardTitle').textContent = R.pieceLabel(p);
      $('pcardRank').textContent = p.kind === 'rank' ? '계급 ' + p.rank : '';
      $('pcardTxt').textContent = abilityText(p);
    } else {
      art.innerHTML = SG.Art && SG.Art.veilLarge ? SG.Art.veilLarge() : '';
      $('pcardTitle').textContent = '정체 미확인';
      $('pcardRank').textContent = '';
      const ih = (!revealAll && p.intel) ? R.intelTitle(p.intel) : '';
      $('pcardTxt').textContent = '전투로 정체가 드러나기 전까지 계급과 종류를 알 수 없다.' + (ih ? ' 지금까지 알려진 것: ' + ih + '.' : '');
    }
    cardFocus = document.activeElement;
    pcardEl.classList.add('on');
    pcardClose.focus();
  }

  function closeCard() {
    pcardEl.classList.remove('on');
    $('pcardArt').textContent = '';          // 닫으면 정체 이미지를 DOM 에서 지운다
    if (cardFocus && cardFocus.focus) cardFocus.focus();
  }

  /* 길게 누르기(550ms) · 우클릭 · I 키. 길게 눌러 열었으면 뒤따르는 click 은 무시한다. */
  let holdTimer = 0, holdX = 0, holdY = 0;
  function cancelHold() { if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; } }
  boardEl.addEventListener('pointerdown', e => {
    const cell = e.target.closest('.cell');
    if (!cell || e.button > 0) return;
    const i = Number(cell.dataset.idx);
    if (!S.board[i]) return;
    holdX = e.clientX; holdY = e.clientY;
    cancelHold();
    holdTimer = setTimeout(() => {
      holdTimer = 0;
      suppressClickUntil = Date.now() + 600;
      openCard(i);
    }, 550);
  });
  boardEl.addEventListener('pointermove', e => {
    if (holdTimer && Math.hypot(e.clientX - holdX, e.clientY - holdY) > 8) cancelHold();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => boardEl.addEventListener(t, cancelHold));
  boardEl.addEventListener('contextmenu', e => {
    const cell = e.target.closest('.cell');
    if (!cell || !S.board[Number(cell.dataset.idx)]) return;
    e.preventDefault();
    openCard(Number(cell.dataset.idx));
  });
  boardEl.addEventListener('keydown', e => {
    if ((e.key !== 'i' && e.key !== 'I') || e.ctrlKey || e.metaKey || e.altKey) return;
    const cell = e.target.closest('.cell');
    if (cell && S.board[Number(cell.dataset.idx)]) { e.preventDefault(); openCard(Number(cell.dataset.idx)); }
  });
  pcardClose.addEventListener('click', closeCard);
  pcardEl.addEventListener('click', e => { if (e.target === pcardEl) closeCard(); });

  /* ── 처음 하는 방법 ───────────────────────────────────────────────────
     게임 상태를 읽지 않는 고정 안내다 — 상대 기물 정보와 무관하다. */
  const tourEl = $('tour');
  const TOUR_RANKS = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  const tourRankGrid = () => '<div class="tourranks">'
    + TOUR_RANKS.map(n => '<div class="tr"><span class="trart">'
      + SG.Art.large({ kind: 'rank', rank: n }) + '</span><b>' + R.rankName(n) + '</b></div>').join('')
    + ['flag', 'bomb'].map(k => '<div class="tr"><span class="trart">' + SG.Art.large({ kind: k })
      + '</span><b>' + (k === 'flag' ? '깃발' : '폭탄') + '</b></div>').join('')
    + '</div>';
  const TOUR = [
    { t: '목표', b: () => '<p>상대의 <b>깃발</b>을 점령하면 이깁니다. 상대의 움직일 수 있는 기물을 모두 없애도 이깁니다.</p>'
      + '<p>10×10 판에서 양쪽이 40기물씩 갖고 시작하며, 상대 기물이 무엇인지는 처음에 알 수 없습니다.</p>' },
    { t: '배치', b: () => '<p>내 진영 <b>아래쪽 4줄</b>에 40기물을 놓습니다. <b>무작위 배치</b>로 한 번에 놓거나, 기물을 끌어서 놓을 수 있습니다.</p>'
      + '<p>이미 놓은 두 기물을 차례로 누르면 자리가 바뀝니다. 다 놓으면 <b>배치 확정</b>을 누릅니다.</p>' },
    { t: '움직임', b: () => '<p>기물은 위·아래·좌·우로 <b>한 칸씩</b> 움직입니다. 대각선은 안 됩니다.</p>'
      + '<p><b>정찰병(2)</b>만 직선으로 여러 칸 갈 수 있습니다. <b>폭탄과 깃발</b>은 움직이지 못하고, 가운데 <b>호수</b>는 지나갈 수 없습니다.</p>'
      + '<p>상대 기물이 있는 칸으로 가면 공격이 됩니다.</p>'
      + '<p><b>정찰병 쓰는 법</b> — 길이 비어 있으면 멀리 있는 기물을 한 번에 칠 수 있고, 상대 <b>깃발에 닿으면 바로 이깁니다.</b> 계급이 낮아 잃어도 부담이 작아서 정보를 얻는 데 씁니다. 다만 정찰병이 져도 그 기물이 <b>폭탄인지는 알 수 없습니다.</b> 폭탄이 아님을 확인하는 것은 공병뿐입니다.</p>' },
    { t: '계급과 전투', b: () => '<p>공격하면 <b>계급이 높은 쪽이 이깁니다.</b> 같은 계급이면 둘 다 사라집니다.</p>'
      + tourRankGrid()
      + '<p><b>첩보(1)</b>는 원수(10)를 <b>먼저 공격할 때만</b> 이깁니다. <b>폭탄</b>을 공격한 기물은 사라지고, <b>공병(3)</b>만 폭탄을 해체합니다.</p>' },
    { t: '정체 숨기기', b: () => '<p>상대 기물은 정체가 가려져 있습니다. 교전에서는 <b>사라진 기물만</b> 정체가 공개되고, 살아남은 기물은 계속 숨겨집니다.</p>'
      + '<p>기물을 <b>길게 누르거나 우클릭</b>하면 기물 카드를 볼 수 있고, 기물을 고르면 오른쪽에 설명이 나옵니다. 처음에는 <b>AI 대전</b>의 <b>신참</b> 난이도로 시작해 보세요.</p>' }
  ];
  let tourIdx = 0, tourFocus = null;

  function renderTour() {
    const s = TOUR[tourIdx];
    $('tourStep').textContent = (tourIdx + 1) + ' / ' + TOUR.length;
    $('tourTitle').textContent = s.t;
    $('tourBody').innerHTML = s.b();
    $('tourPrev').disabled = tourIdx === 0;
    $('tourNext').textContent = tourIdx === TOUR.length - 1 ? '시작하기' : '다음';
    $('tourDots').innerHTML = TOUR.map((_, i) => '<i' + (i === tourIdx ? ' class="on"' : '') + '></i>').join('');
  }
  function openTour() {
    tourIdx = 0;
    renderTour();
    tourFocus = document.activeElement;
    tourEl.classList.add('on');
    $('tourNext').focus();
  }
  function closeTour() {
    tourEl.classList.remove('on');
    try { window.localStorage.setItem(STORE_TOUR, '1'); } catch (e) { /* 저장 불가여도 진행 */ }
    if (tourFocus && tourFocus.focus) tourFocus.focus();
  }
  $('tourBtn').addEventListener('click', openTour);
  $('tourClose').addEventListener('click', closeTour);
  $('tourPrev').addEventListener('click', () => { if (tourIdx > 0) { tourIdx--; renderTour(); } });
  $('tourNext').addEventListener('click', () => {
    if (tourIdx < TOUR.length - 1) { tourIdx++; renderTour(); } else closeTour();
  });
  tourEl.addEventListener('click', e => { if (e.target === tourEl) closeTour(); });
  function tourSeen() {
    try { return window.localStorage.getItem(STORE_TOUR) === '1'; } catch (e) { return true; }
  }

  /* ── 규칙 · 검증 모달 ───────────────────────────────────────────────── */
  function openRules() {
    lastFocused = document.activeElement;
    rulesEl.classList.add('on');
    rulesBtn.setAttribute('aria-expanded', 'true');
    rulesClose.focus();
  }

  function closeRules() {
    rulesEl.classList.remove('on');
    rulesBtn.setAttribute('aria-expanded', 'false');
    if (lastFocused && lastFocused.focus) lastFocused.focus();
  }

  /* ── 대국 보관함 ──────────────────────────────────────────────────────
     저장 키는 **기존 자동 저장(STORE_KEY)·보기 설정(STORE_VIEW)과 별도**다.
     기존 대국 기록을 덮어쓰거나 지우지 않는다.
     목록에는 진행 정보만 표시하며 상대 기물의 정체는 담지 않는다(은닉 원칙). */
  const archive = SG.Archive ? SG.Archive.create(window.localStorage) : null;

  function archMsg(text, kind) {
    if (!archMsgEl) return;
    archMsgEl.textContent = text || '';
    archMsgEl.className = 'archmsg' + (kind ? ' ' + kind : '');
  }

  function renderArchive() {
    if (!archListEl || !archive) return;
    archListEl.textContent = '';

    const r = archive.list();
    if (!r.ok) { archMsg(r.msg, 'no'); return; }
    if (!r.items.length) { archMsg('보관된 대국이 없습니다.', ''); return; }

    for (const it of r.items) {
      const li = document.createElement('li');
      li.className = 'aritem';

      const lab = document.createElement('span');
      lab.className = 'arlabel';
      lab.textContent = it.label;

      const acts = document.createElement('div');
      acts.className = 'aracts';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.textContent = '불러오기';
      loadBtn.addEventListener('click', () => loadArchived(it.id));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'danger';
      delBtn.textContent = '삭제';
      delBtn.addEventListener('click', () => {
        const d = archive.remove(it.id);
        if (!d.ok) { archMsg(d.msg, 'no'); return; }
        /* 목록을 먼저 다시 그리고 메시지를 나중에 쓴다.
           순서를 뒤집으면 목록이 비었을 때 빈 상태 문구("보관된 대국이 없습니다")가
           방금 한 삭제 결과를 덮어써, 사용자가 삭제 여부를 확인할 수 없다. */
        renderArchive();
        archMsg('기록을 삭제했습니다.', 'ok');
      });

      acts.append(loadBtn, delBtn);
      li.append(lab, acts);
      archListEl.appendChild(li);
    }
  }

  /* 보관된 대국 불러오기 — 현재 대국을 대체한다. */
  function loadArchived(id) {
    if (!archive) return;

    /* 현재 대국을 덮어쓰고 자동 저장도 함께 대체되므로 확인을 받는다 */
    if (S.phase === 'play' && !window.confirm(
      '진행 중인 현재 대국을 닫고 보관된 대국을 불러옵니다. 계속하시겠습니까?')) {
      return;
    }

    const r = archive.loadState(id);
    if (!r.ok) { archMsg(r.msg, 'no'); return; }

    aiToken += 1;
    S = r.state;

    /* 불러온 대국은 **다른 판**이다. 이전 판의 되돌리기 스냅샷을 남기면
       다른 대국의 국면으로 복원될 수 있으므로 반드시 버린다. */
    undoStack.length = 0;

    selected = null;
    trayPick = null;
    viewOverride = null;
    pendingPass = false;
    passEl.classList.remove('on');
    revealAll = false;
    chkReveal.checked = false;
    hideWin();
    clearCapture();
    clearFx();

    diffSel.value = S.difficulty || 'standard';
    if (chkBackLimit) chkBackLimit.checked = S.backLimit !== false;

    render();
    persist();

    /* 핫시트면 인계부터 다시 시작한다(부트스트랩과 같은 규칙) */
    if (S.mode === 'hotseat' && S.phase !== 'over') openPass();

    archMsg('불러왔습니다 · ' + archive.labelOf(r.record), 'ok');
  }

  if (archSaveBtn) {
    archSaveBtn.addEventListener('click', () => {
      if (!archive) { archMsg('보관함을 사용할 수 없습니다.', 'no'); return; }
      const r = archive.save(S);
      if (!r.ok) { archMsg(r.msg, 'no'); return; }
      archMsg('저장했습니다 · ' + r.label
        + (r.dropped ? ' (오래된 기록 ' + r.dropped + '건이 밀려남)' : ''), 'ok');
      renderArchive();
    });
  }

  if (archExportBtn) {
    archExportBtn.addEventListener('click', () => {
      if (!archive) return;
      let text = '', stamp = 'game';
      try {
        const raw = JSON.parse(JSON.stringify(R.save(S)));
        stamp = archive.fileStamp(new Date().toISOString());
        text = archive.toJson({
          savedAt: new Date().toISOString(),
          label: '',
          meta: archive.metaOf(raw),
          state: raw
        });
      } catch (err) {
        archMsg('파일을 만들지 못했습니다.', 'no');
        return;
      }

      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'acies-' + stamp + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      /* 즉시 해제하면 일부 브라우저에서 다운로드가 취소되므로 잠시 뒤 해제한다 */
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* 무시 */ } }, 4000);

      archMsg('파일로 내보냈습니다. 다른 브라우저에서 가져올 수 있습니다.', 'ok');
    });
  }

  if (archImportBtn && archFileEl) {
    archImportBtn.addEventListener('click', () => { archFileEl.click(); });

    archFileEl.addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (!f || !archive) return;

      const reader = new FileReader();
      reader.onload = () => {
        const r = archive.importJson(String(reader.result || ''));
        if (r.ok) { archMsg('가져왔습니다 · ' + r.label, 'ok'); renderArchive(); }
        else archMsg(r.msg, 'no');
        /* 같은 파일을 다시 골라도 change 가 발생하도록 값을 비운다 */
        archFileEl.value = '';
      };
      reader.onerror = () => {
        archMsg('파일을 읽지 못했습니다.', 'no');
        archFileEl.value = '';
      };
      reader.readAsText(f);
    });
  }

  rulesBtn.addEventListener('click', openRules);
  rulesClose.addEventListener('click', closeRules);

  rulesEl.addEventListener('click', e => {
    if (e.target === rulesEl) closeRules();
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (tourEl.classList.contains('on')) closeTour();
    else if (pcardEl.classList.contains('on')) closeCard();
    else if (rulesEl.classList.contains('on')) closeRules();
    else if (winEl.classList.contains('on')) hideWin();
  });

  /* Ctrl+Z / Cmd+Z — 수 되돌리기.
     입력 상자에 포커스가 있으면 브라우저 기본 되돌리기를 양보한다. */
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
    if (e.shiftKey) return;                 // Ctrl+Shift+Z 는 다른 관례에 양보
    const t = e.target;
    const tagName = t && t.tagName ? t.tagName.toLowerCase() : '';
    if (tagName === 'input' || tagName === 'textarea' || (t && t.isContentEditable)) return;
    e.preventDefault();
    doUndo();
  });

  /* ── 자체검증 실행 ──────────────────────────────────────────────────── */
  runTestsBtn.addEventListener('click', () => {
    runTestsBtn.disabled = true;
    runTestsBtn.textContent = '실행 중…';
    testOutEl.textContent = '';

    setTimeout(() => {
      let report;
      try {
        report = SG.SelfTest.run();
      } catch (err) {
        const p = document.createElement('p');
        p.className = 'row no';
        p.textContent = '검증 실행 실패: ' + (err && err.message ? err.message : String(err));
        testOutEl.appendChild(p);
        runTestsBtn.disabled = false;
        runTestsBtn.textContent = '다시 검증';
        return;
      }
      renderTests(report);
      runTestsBtn.disabled = false;
      runTestsBtn.textContent = '다시 검증';
    }, 30);
  });

  function renderTests(report) {
    testOutEl.textContent = '';

    const sum = document.createElement('p');
    sum.className = 'summary';
    const total = document.createElement('span');
    total.textContent = '총 ' + report.total + '개';
    const pass = document.createElement('span');
    pass.className = 'pass';
    pass.textContent = '통과 ' + report.passed;
    const fail = document.createElement('span');
    fail.className = report.failed ? 'fail' : '';
    fail.textContent = '실패 ' + report.failed;
    sum.append(total, pass, fail);
    testOutEl.appendChild(sum);

    let group = null;
    for (const r of report.results) {
      if (r.group !== group) {
        group = r.group;
        const g = document.createElement('p');
        g.className = 'group';
        g.textContent = String(group || '기타');
        testOutEl.appendChild(g);
      }

      const row = document.createElement('p');
      row.className = 'row ' + (r.ok ? 'ok' : 'no');

      const mk = document.createElement('span');
      mk.className = 'mk';
      mk.textContent = r.ok ? '✓' : '✕';

      const name = document.createElement('span');
      name.textContent = r.name;

      row.append(mk, name);

      if (!r.ok) {
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = ' — ' + r.error;
        row.appendChild(detail);
      }
      testOutEl.appendChild(row);
    }
  }

  /* ── 전장 보기 전환 ───────────────────────────────────────────────────
     배경 재질만 바꾼다. 칸·기물 DOM과 클릭 처리는 두 보기가 동일하므로
     규칙 판정에는 어떤 영향도 없다.                                        */
  const VIEWS = ['map', 'plains'];
  let currentView = 'map';

  function applyView(name) {
    const view = VIEWS.indexOf(name) >= 0 ? name : 'map';
    currentView = view;

    if (boardframeEl) boardframeEl.dataset.view = view;
    for (const b of viewBtns) {
      b.setAttribute('aria-pressed', b.dataset.view === view ? 'true' : 'false');
    }
  }

  function saveView(name) {
    try {
      localStorage.setItem(STORE_VIEW, name);
    } catch (err) {
      /* 저장 불가(사생활 보호 모드) — 보기 전환 자체는 계속 동작한다 */
    }
  }

  function loadView() {
    try {
      const v = localStorage.getItem(STORE_VIEW);
      return VIEWS.indexOf(v) >= 0 ? v : 'map';
    } catch (err) {
      return 'map';
    }
  }

  for (const b of viewBtns) {
    b.addEventListener('click', () => {
      applyView(b.dataset.view);
      saveView(currentView);
      /* 보기를 바꿔도 선택 상태는 유지한다 — 오조작 방지 */
      render();
    });
  }

  /* ── 부트스트랩 ─────────────────────────────────────────────────────── */
  function boot() {
    /* 보기 설정은 대국 복원과 무관하게 먼저 적용한다 */
    applyView(loadView());

    const saved = restore();

    if (saved) {
      S = saved;
      diffSel.value = S.difficulty || 'standard';
      if (chkBackLimit) chkBackLimit.checked = S.backLimit !== false;
      render();
      /* 핫시트에서 새로고침했다면 화면 인계부터 다시 시작한다 */
      if (S.mode === 'hotseat' && S.phase !== 'over' && !revealAll) openPass();
      return;
    }

    startGame('ai');
    /* 저장된 대국이 없는 첫 방문에만 한 번 자동으로 띄운다 */
    if (!tourSeen()) openTour();
  }

  boot();
  /* 보관함 목록은 대국 복원과 무관하므로 부팅 뒤에 한 번 그린다. */
  renderArchive();

  /* 디버깅용 최소 노출 (콘솔에서 상태 확인) */
  SG.app = {
    state: () => S,
    rules: R,
    archive: archive,
    startGame: startGame,
    redraw: render,
    /* 검증 하네스가 실제 배선을 통과해 보관함을 다룰 수 있게 노출한다 */
    renderArchive: renderArchive,
    loadArchived: loadArchived
  };
})(window);
