/* =========================================================================
   Stratego FIELD PROTOCOL — 계급 일러스트
   계급·종류별 SVG 아이콘과, 은폐 기물용 단일 실루엣을 제공한다.

   설계 원칙
     · 모든 아이콘은 currentColor만 사용한다 → CSS 색상 규칙(아군/적군/공개)을
       그대로 상속하므로 대비율과 색 일관성이 자동으로 유지된다.
     · 24×24 뷰박스 고정 → 어떤 칸 크기에서도 비례가 깨지지 않는다.
     · 은폐 기물은 계급과 무관한 '단일 실루엣'만 받는다.
       계급별 아이콘을 숨겨서 그리면 DOM에 정체가 남아 정보가 새어 나간다.
   ========================================================================= */
(function (global) {
  'use strict';

  const SG = global.SG || (global.SG = {});

  /* 공통 SVG 래퍼 — 장식 요소이므로 접근성 트리에서 제외한다 */
  function svg(inner) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"'
      + ' stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'
      + ' aria-hidden="true" focusable="false">' + inner + '</svg>';
  }

  /* ── 종류별 ───────────────────────────────────────────────────────────── */
  const KIND = {
    /* 깃발 — 깃대 + 펄럭이는 천 */
    flag: '<path d="M7.4 3.4v17.2"/>'
      + '<path d="M7.4 4.4h11.2l-2.7 3.5 2.7 3.5H7.4z" fill="currentColor" stroke="none"/>',

    /* 폭탄 — 구체 + 도화선 + 불꽃 */
    bomb: '<circle cx="10.8" cy="14.4" r="5.9"/>'
      + '<path d="M15.2 9.4c1.5-1 2.4-2.3 2.1-3.8"/>'
      + '<circle cx="18.1" cy="4.6" r="1.5" fill="currentColor" stroke="none"/>'
  };

  /* ── 계급별 ───────────────────────────────────────────────────────────── */
  const RANK = {
    /* 10 원수 — 성(星) */
    10: '<path d="M12 3.2l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"'
      + ' fill="currentColor" stroke="none"/>',

    /* 9 대장 — 관(冠) */
    9: '<path d="M3.1 18.3l-1-10 4.9 3.6L12 5.2l5 6.7 4.9-3.6-1 10z" fill="currentColor" stroke="none"/>'
      + '<path d="M3.4 19.3h17.2v2.2H3.4z" fill="currentColor" stroke="none"/>',

    /* 8 대령 — 방패 */
    8: '<path d="M12 3.4l7.4 2.5v5.4c0 4.4-3 7.5-7.4 9.1-4.4-1.6-7.4-4.7-7.4-9.1V5.9z"/>',

    /* 5·6·7 은 '막대 개수'만으로 구분하는 계급이라 최소 칸(23.7px)에서
       줄 사이 간격이 뭉개지면 순위가 뒤바뀐다. 24 유닛 뷰박스가 23.7px 칸에서
       약 12.3px 로 그려지므로(배율 ≈0.51) 간격을 2.4유닛 이상(≈1.2px)으로 벌리고
       막대 높이도 함께 키워, 안티앨리어싱에 의존하지 않게 했다. */

    /* 7 소령 — 세 줄 (간격 2.4유닛) */
    7: '<path d="M4.6 5.6h14.8v2.8H4.6z" fill="currentColor" stroke="none"/>'
      + '<path d="M4.6 10.8h14.8v2.8H4.6z" fill="currentColor" stroke="none"/>'
      + '<path d="M4.6 16h14.8v2.8H4.6z" fill="currentColor" stroke="none"/>',

    /* 6 대위 — 두 줄 (간격 2.8유닛) */
    6: '<path d="M4.6 7h14.8v3.6H4.6z" fill="currentColor" stroke="none"/>'
      + '<path d="M4.6 13.4h14.8v3.6H4.6z" fill="currentColor" stroke="none"/>',

    /* 5 중위 — 한 줄 */
    5: '<path d="M4.6 10h14.8v4H4.6z" fill="currentColor" stroke="none"/>',

    /* 4 하사 — 갈매기(^) */
    4: '<path d="M5.2 15.4l6.8-7 6.8 7" stroke-width="2.6"/>',

    /* 3 공병 — 곡괭이 */
    3: '<path d="M5.4 19.4L14.8 10" stroke-width="2.4"/>'
      + '<path d="M11.2 6.6c3.2-1.9 7-1.2 9.2 1.6-2.6-.6-5.2.1-7.2 1.8z" fill="currentColor" stroke="none"/>',

    /* 2 정찰병 — 쌍안경 */
    2: '<circle cx="7.6" cy="14.4" r="3.4"/>'
      + '<circle cx="16.4" cy="14.4" r="3.4"/>'
      + '<path d="M11 14.4h2"/>'
      + '<path d="M7.6 11V7.8"/><path d="M16.4 11V7.8"/>',

    /* 1 첩보 — 단검 */
    1: '<path d="M12 3.2l2.3 3.2v7.6H9.7V6.4z" fill="currentColor" stroke="none"/>'
      + '<path d="M7.2 14.2h9.6" stroke-width="2.2"/>'
      + '<path d="M12 16.6v4" stroke-width="2.2"/>'
  };

  /* ── 은폐 실루엣 ──────────────────────────────────────────────────────
     계급·종류와 무관한 단일 형상. 어떤 기물인지 형상으로 구분할 수 없어야 한다. */
  const CONCEALED = '<path d="M12 4.4c2.2 0 4 1.8 4 4.1 0 1-.4 2-1 2.7'
    + ' 2 .9 3.4 3 3.4 5.4v2.6H5.6v-2.6c0-2.4 1.4-4.5 3.4-5.4'
    + ' -.6-.7-1-1.7-1-2.7 0-2.3 1.8-4.1 4-4.1z" fill="currentColor" stroke="none"/>';

  /* 정체가 드러난 기물의 아이콘 */
  function forPiece(p) {
    if (!p) return '';
    if (p.kind === 'flag') return svg(KIND.flag);
    if (p.kind === 'bomb') return svg(KIND.bomb);
    const inner = RANK[p.rank];
    return inner ? svg(inner) : '';
  }

  /* 은폐 기물의 실루엣 — 모든 기물에 동일한 형상 */
  function concealed() {
    return svg(CONCEALED);
  }

  /* 아이콘 보유 여부 (없으면 숫자 표시로 폴백) */
  function has(p) {
    if (!p) return false;
    if (p.kind === 'flag' || p.kind === 'bomb') return true;
    return Object.prototype.hasOwnProperty.call(RANK, p.rank);
  }

  /* ── 큰 화면용 이미지 (교전 연출·정보 카드용) ─────────────────────────────
     생성 이미지가 있는 종류만 쓰고, 없으면 기존 SVG 로 되돌린다.
     은닉 원칙은 SVG 와 같다 — 은폐 기물에는 veilLarge() 한 장만 쓰고,
     계급 이미지는 정체가 드러난 기물에만 만들어 DOM 에 정체가 남지 않게 한다. */
  const IMG_DIR = 'images/art/webp/';
  const LARGE = { marshal: 'marshal', scout: 'scout', bomb: 'bomb', flag: 'flag' };
  /* 계급 → 큰 그림 파일명. 12종 전부 이미지가 있다. */
  const LARGE_RANK = { 10: 'marshal', 9: 'general', 8: 'colonel', 7: 'major', 6: 'captain', 5: 'lieutenant', 4: 'sergeant', 3: 'engineer', 2: 'scout', 1: 'spy' };

  function img(name) {
    return '<img src="' + IMG_DIR + name + '.webp" alt="" draggable="false">';
  }

  /* 정체가 드러난 기물의 큰 그림. 이미지가 없는 종류는 SVG 로 폴백한다. */
  function large(p) {
    if (!p) return '';
    if (p.kind === 'bomb') return img(LARGE.bomb);
    if (p.kind === 'flag') return img(LARGE.flag);
    if (p.kind === 'rank' && LARGE_RANK[p.rank]) {
      /* 계급 번호는 그림에 굽지 않고 겹쳐 얹는다 — 보드판과 같은 규칙(깃발·폭탄은 번호 없음) */
      return img(LARGE_RANK[p.rank]) + '<span class="big-rk">' + p.rank + '</span>';
    }
    return forPiece(p);
  }

  /* 은폐 기물의 큰 그림 — 모든 기물에 같은 한 장 */
  function veilLarge() {
    return img('veil');
  }

  /* 첫 교전에서 이미지가 늦게 뜨지 않도록 은폐 이미지를 미리 받아 둔다 */
  if (typeof Image !== 'undefined') {
    new Image().src = IMG_DIR + 'veil.webp';
  }

  SG.Art = {
    forPiece: forPiece,
    concealed: concealed,
    large: large,
    veilLarge: veilLarge,
    has: has,
    ranks: Object.keys(RANK).map(Number)
  };
})(typeof window !== 'undefined' ? window : globalThis);
