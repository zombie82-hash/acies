/* =========================================================================
   Stratego FIELD PROTOCOL — UI 실측 점검
   브라우저에서 현재 화면을 직접 측정한다. 주관적 인상이 아니라 수치를 낸다.
     · WCAG 대비율 (AA 4.5:1 / 큰 텍스트 3:1)
     · 터치 목표 크기 (WCAG 2.5.8 최소 24px, 권장 44px)
     · 가로 오버플로
     · 구성 요소 인벤토리
     · 접근성 속성(role/aria) 및 모션 감소 설정
   ========================================================================= */
(function (global) {
  'use strict';

  const SG = global.SG || (global.SG = {});

  /* ── 색 유틸 ────────────────────────────────────────────────────────── */
  function parseColor(str) {
    if (!str) return null;
    const m = /rgba?\(([^)]+)\)/.exec(str);
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    if (p.length < 3 || p.some(isNaN)) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }

  function luminance(c) {
    const v = [c.r, c.g, c.b].map(x => {
      const s = x / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }

  function contrast(fg, bg) {
    const a = luminance(fg), b = luminance(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  /* 요소의 실제 배경색을 조상으로 거슬러 올라가 찾는다.
     그라디언트 안의 장식용 반투명 스톱(스캔라인 등)은 배경이 아니므로
     alpha가 낮은 스톱을 건너뛰고 가장 불투명한 스톱을 채택한다. */
  function effectiveBackground(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      const s = getComputedStyle(node);

      const solid = parseColor(s.backgroundColor);
      if (solid && solid.a > 0.05) return solid;

      const img = s.backgroundImage;
      if (img && img !== 'none') {
        const stops = (img.match(/rgba?\([^)]+\)/g) || [])
          .map(parseColor)
          .filter(c => c && c.a >= 0.2);
        if (stops.length) {
          return stops.reduce((best, c) => (c.a >= best.a ? c : best), stops[0]);
        }
      }
      node = node.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  /* ── 대비 검사 ──────────────────────────────────────────────────────── */
  function contrastOf(el) {
    if (!el) return null;
    const s = getComputedStyle(el);
    const fg = parseColor(s.color);
    if (!fg) return null;
    const bg = effectiveBackground(el);

    const size = parseFloat(s.fontSize);
    const bold = parseInt(s.fontWeight, 10) >= 700;
    const large = size >= 24 || (size >= 18.66 && bold);
    const need = large ? 3.0 : 4.5;

    return {
      ratio: contrast(fg, bg),
      need: need,
      size: size,
      pass: contrast(fg, bg) >= need
    };
  }

  const TARGETS = [
    ['상태 문구', '#status'],
    ['안내 문구', '#hintbar'],
    ['카드 제목', '.card > h2'],
    ['보드 좌표', '.coord'],
    ['전과 목록', '#casAList'],
    ['기록 빈 상태', '.log .empty'],
    ['보조 버튼', '#btnShuffle'],
    ['주요 버튼', '#btnMain'],
    ['비활성 진영', '#sideB'],
    ['각주', '.footnote'],
    ['모드 버튼', '#modeHot'],
    ['상단 라벨', '.eyebrow']
  ];

  /* ── 실행 ───────────────────────────────────────────────────────────── */
  function run() {
    const findings = [];
    const checks = [];
    const warnings = [];

    const push = (name, ok, detail) => checks.push({ name, ok, detail });

    /* 1) 대비율 */
    const contrastRows = [];
    for (const t of TARGETS) {
      const el = document.querySelector(t[1]);
      const r = contrastOf(el);
      if (!r) { contrastRows.push({ label: t[0], missing: true }); continue; }
      contrastRows.push({
        label: t[0], ratio: r.ratio, need: r.need, size: r.size, pass: r.pass
      });
      if (!r.pass) {
        findings.push(t[0] + ' 대비율 ' + r.ratio.toFixed(2) + ':1 (기준 ' + r.need + ':1)');
      }
    }
    const contrastFail = contrastRows.filter(r => r.pass === false).length;
    push('텍스트 대비율 (WCAG AA)',
      contrastFail === 0,
      contrastFail === 0
        ? contrastRows.length + '개 항목 모두 기준 충족'
        : contrastFail + '개 항목 기준 미달');

    /* 2) 터치 목표 */
    const cellEl = document.querySelector('.cell');
    const cellBox = cellEl ? cellEl.getBoundingClientRect() : null;
    const cellSize = cellBox ? cellBox.width : 0;
    push('게임 칸 크기', cellSize >= 24,
      cellSize.toFixed(1) + 'px (최소 24px, 권장 44px'
      + (cellSize >= 44 ? ' — 충족)' : ' — 24px 이상이므로 사용 가능)'));
    if (cellSize < 24) findings.push('게임 칸이 ' + cellSize.toFixed(1) + 'px로 너무 작습니다');

    const btnBoxes = Array.from(document.querySelectorAll('.btn, .modebtn, .ghostbtn'))
      .map(b => b.getBoundingClientRect())
      .filter(b => b.height > 0);
    if (btnBoxes.length) {
      const minH = Math.min.apply(null, btnBoxes.map(b => b.height));
      push('버튼 최소 높이', minH >= 28, minH.toFixed(1) + 'px');
      if (minH < 28) warnings.push('버튼 높이가 ' + minH.toFixed(1) + 'px입니다');
    }

    /* 3) 오버플로 */
    const vw = window.innerWidth;
    const docW = document.documentElement.scrollWidth;
    const overflow = docW - vw;
    push('가로 오버플로 없음', overflow <= 1,
      overflow <= 1 ? '문서 폭 ' + docW + 'px = 화면 폭' : '+' + overflow + 'px 넘침');
    if (overflow > 1) findings.push('가로 스크롤이 ' + overflow + 'px 발생합니다');

    /* 4) 보드 완전 노출 */
    const frame = document.querySelector('.boardframe');
    if (frame) {
      const fb = frame.getBoundingClientRect();
      push('전장이 화면 안에 들어옴', fb.width <= vw,
        '전장 폭 ' + fb.width.toFixed(0) + 'px / 화면 ' + vw + 'px');
      if (fb.width > vw) findings.push('전장이 화면 폭을 초과합니다');
    }

    /* 5) 인벤토리 */
    const inventory = {
      '칸': document.querySelectorAll('.cell').length,
      '호수': document.querySelectorAll('.cell.lake').length,
      '기물': document.querySelectorAll('.piece').length,
      '좌표 라벨': document.querySelectorAll('.coord').length,
      '버튼': document.querySelectorAll('button').length,
      '오버레이': document.querySelectorAll('.pass, .flagwin, .modal').length
    };
    push('전장 구성', inventory['칸'] === 100 && inventory['호수'] === 8,
      '칸 ' + inventory['칸'] + ' · 호수 ' + inventory['호수']
      + ' · 기물 ' + inventory['기물'] + ' · 좌표 ' + inventory['좌표 라벨']);

    /* 6) 접근성 속성 */
    const board = document.getElementById('board');
    const liveEl = document.getElementById('announce');
    const logEl = document.getElementById('log');
    const rulesEl = document.getElementById('rules');
    /* 보드는 role="group" 이다. 100개 칸은 데이터 표가 아니라 라벨된 <button> 집합이라
       role="grid"(row/gridcell 자식 요구)를 선언하면 aria-required-children 위반이 된다.
       여기서는 실제로 부여된 역할과 이름을 그대로 확인한다.

       낭독 리전은 #announce 하나만 둔다. 통신 기록(#log)은 매 렌더마다 60줄을
       다시 그리므로 라이브 리전으로 두면 재낭독이 폭주한다(실측 1031자).
       그래서 **#log 가 라이브 리전이 아닌 것**까지 함께 검사한다. */
    const ariaOk = board && board.getAttribute('role') === 'group'
      && (board.getAttribute('aria-label') || '').length > 0
      && liveEl && liveEl.getAttribute('aria-live')
      && logEl && !logEl.hasAttribute('aria-live')
      && rulesEl && rulesEl.getAttribute('aria-modal') === 'true';
    push('접근성 속성', !!ariaOk,
      '보드 role=group · 낭독 리전 #announce · 기록은 정적 목록 · 모달 aria-modal');

    /* 7) 모션 감소 */
    const reduced = global.matchMedia
      ? global.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
    push('모션 감소 설정 감지', true,
      reduced ? '사용자가 모션 감소를 켰습니다 — 애니메이션 정지' : '현재 기본 모드');

    /* 8) 키보드 도달 */
    const focusables = document.querySelectorAll(
      'button:not([disabled]), select, input, summary'
    ).length;
    push('키보드 도달 요소', focusables > 0, focusables + '개');

    /* 9) 키보드 탐색 구조 (roving tabindex)
       보드는 92개 칸이다. 모든 칸이 Tab 정지점이면 판을 가로지르는 데 수십 번의
       Tab 이 필요하므로, 정지점은 보드 전체에 하나만 두고 이동은 방향키가 맡는다.
       여기서는 그 불변식이 실제 DOM 에서 유지되는지만 측정한다. */
    const openCells = Array.prototype.slice.call(
      document.querySelectorAll('.cell:not(.lake)')
    );
    const stops = openCells.filter(c => c.tabIndex === 0);
    const reachable = openCells.filter(c => c.tabIndex >= 0).length;
    push('보드 Tab 정지점 1개 (roving tabindex)',
      openCells.length > 0 && stops.length === 1,
      '칸 ' + openCells.length + '개 중 정지점 ' + stops.length + '개'
      + (stops.length === 1 ? ' — 포커스 ' + stops[0].getAttribute('aria-label') : ''));
    if (openCells.length > 0 && stops.length !== 1) {
      findings.push('보드의 Tab 정지점이 ' + stops.length + '개입니다 (1개여야 함)');
    }

    const lakes = Array.prototype.slice.call(document.querySelectorAll('.cell.lake'));
    push('호수 칸은 포커스 제외', lakes.every(c => c.tabIndex === -1),
      '호수 ' + lakes.length + '칸');
    push('모든 칸에 접근성 이름', openCells.every(
      c => (c.getAttribute('aria-label') || '').length > 0),
      '이름 없는 칸 ' + openCells.filter(
        c => !(c.getAttribute('aria-label') || '').length).length + '개'
      + ' · Tab 도달 가능 ' + reachable + '칸');

    return {
      checks: checks,
      contrast: contrastRows,
      inventory: inventory,
      findings: findings,
      warnings: warnings,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      ok: findings.length === 0,
      passed: checks.filter(c => c.ok).length,
      total: checks.length
    };
  }

  SG.UICheck = { run: run, contrastOf: contrastOf, contrast: contrast };
})(window);
