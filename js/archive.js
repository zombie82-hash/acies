/* =========================================================================
   Stratego FIELD PROTOCOL — 대국 보관함 (저장 / 불러오기 / 파일 입출력)
   DOM 접근 없음 · 저장소는 주입받는다(테스트에서 실제 localStorage 를 건드리지 않기 위함).
   window.SG.Archive.create(storage) 로 사용한다.

   설계 원칙
     · 저장 키는 **새 키**다. 기존 자동 저장 키(`stratego.fieldprotocol.v2`)와
       보기 설정 키를 절대 건드리지 않는다 — 기존 대국 기록을 훼손하지 않기 위함.
     · 불러오기·가져오기는 반드시 R.load() 를 통과시킨 뒤 **정규화한 상태**를 저장한다.
       외부 파일은 신뢰할 수 없으므로 원본 JSON 을 그대로 보관하지 않는다.
     · 목록 메타데이터에는 **기물의 정체를 넣지 않는다.** 계급·id·판 배열을 담으면
       보관함 화면이 곧 정보 누출 경로가 된다. 전과 '개수'는 양측 공개 정보라 안전하다.
   ========================================================================= */
(function (global) {
  'use strict';

  const SG = global.SG || (global.SG = {});
  const R = SG.Rules;

  const KEY = 'stratego.fieldprotocol.saved.v1';
  const MAX_SLOTS = 12;
  const FILE_KIND = 'stratego-field-protocol/archive-record';

  const pad = n => (n < 10 ? '0' + n : String(n));

  function fmtDate(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return '—';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fileStamp(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return 'game';
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate())
      + '-' + pad(d.getHours()) + pad(d.getMinutes());
  }

  /* 목록에 쓰는 요약. **정체 정보는 넣지 않는다** (계급·id·판 배열 금지). */
  function metaOf(raw) {
    const losses = raw && raw.losses ? raw.losses : {};
    return {
      mode: raw.mode === 'ai' ? 'ai' : 'hotseat',
      phase: raw.phase,
      turn: raw.turn,
      plies: typeof raw.plies === 'number' ? raw.plies : 0,
      winner: raw.winner === 'A' || raw.winner === 'B' ? raw.winner : null,
      draw: raw.draw === true,
      difficulty: raw.difficulty || 'standard',
      lostA: Array.isArray(losses.A) ? losses.A.length : 0,
      lostB: Array.isArray(losses.B) ? losses.B.length : 0
    };
  }

  function labelOf(rec) {
    const m = rec.meta || {};
    const name = m.mode === 'ai' ? 'AI 대전' : '2인 핫시트';
    let state;
    if (m.phase === 'over') {
      state = m.draw ? '무승부'
        : (R.SIDE[m.winner] ? R.SIDE[m.winner].name + ' 승' : '종료');
    } else if (m.phase === 'setup') {
      state = '배치 중';
    } else {
      state = m.plies + '수 진행';
    }
    return fmtDate(rec.savedAt) + ' · ' + name + ' · ' + state;
  }

  let seq = 0;
  function newId() {
    seq += 1;
    return 'g' + Date.now().toString(36) + seq.toString(36)
      + Math.random().toString(36).slice(2, 6);
  }

  /* 저장소를 주입받아 보관함 API 를 만든다.
     storage 는 getItem/setItem/removeItem 만 있으면 되고, 예외를 던져도 된다. */
  function create(storage) {
    const store = storage;

    function readAll() {
      let raw = null;
      try {
        raw = store.getItem(KEY);
      } catch (err) {
        return { ok: false, items: [], msg: '브라우저 저장소를 읽을 수 없습니다.' };
      }
      if (!raw) return { ok: true, items: [] };

      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        /* 손상된 보관함은 **지우지 않는다.** 읽기만 실패로 알리고 그대로 둔다. */
        return { ok: false, items: [], msg: '보관함 데이터가 손상되어 읽지 못했습니다.' };
      }
      if (!parsed || !Array.isArray(parsed.items)) {
        return { ok: false, items: [], msg: '보관함 형식이 올바르지 않습니다.' };
      }
      /* 형식이 깨진 항목만 걸러 낸다 — 나머지 기록은 살린다. */
      const items = parsed.items.filter(it => (
        it && typeof it.id === 'string' && it.state && typeof it.state === 'object'
      ));
      return { ok: true, items: items };
    }

    function writeAll(items) {
      try {
        store.setItem(KEY, JSON.stringify({ v: 1, items: items }));
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          msg: '저장 공간이 부족해 보관하지 못했습니다. 오래된 기록을 지운 뒤 다시 시도하십시오.'
        };
      }
    }

    function list() {
      const r = readAll();
      return {
        ok: r.ok,
        msg: r.msg || '',
        items: r.items.map(it => ({
          id: it.id,
          savedAt: it.savedAt || '',
          meta: it.meta || metaOf(it.state),
          label: labelOf({ savedAt: it.savedAt, meta: it.meta || metaOf(it.state) })
        }))
      };
    }

    /* 현재 대국을 보관한다. 오래된 것부터 밀어낸다. */
    function save(state) {
      if (!state) return { ok: false, msg: '저장할 대국이 없습니다.' };
      const r = readAll();
      if (!r.ok) return { ok: false, msg: r.msg };

      let raw = null;
      try {
        /* 참조 공유를 끊기 위해 직렬화 한 번을 거친다 */
        raw = JSON.parse(JSON.stringify(R.save(state)));
      } catch (err) {
        return { ok: false, msg: '대국 상태를 저장 형식으로 바꾸지 못했습니다.' };
      }

      const rec = {
        id: newId(),
        savedAt: new Date().toISOString(),
        meta: metaOf(raw),
        state: raw
      };
      const items = r.items.concat([rec]);
      let dropped = 0;
      while (items.length > MAX_SLOTS) { items.shift(); dropped += 1; }

      const w = writeAll(items);
      if (!w.ok) return { ok: false, msg: w.msg };
      return { ok: true, id: rec.id, label: labelOf(rec), dropped: dropped };
    }

    function get(id) {
      const r = readAll();
      if (!r.ok) return { ok: false, msg: r.msg };
      const it = r.items.filter(x => x.id === id)[0];
      if (!it) return { ok: false, msg: '보관된 대국을 찾지 못했습니다.' };
      return { ok: true, record: it };
    }

    /* 불러오기 — 엔진 검증을 통과한 상태만 돌려준다. */
    function loadState(id) {
      const g = get(id);
      if (!g.ok) return g;
      let st = null;
      try {
        st = R.load(g.record.state);
      } catch (err) {
        st = null;
      }
      if (!st) {
        return { ok: false, msg: '이 기록은 현재 규칙 버전으로 읽을 수 없습니다.' };
      }
      return { ok: true, state: st, record: g.record };
    }

    function remove(id) {
      const r = readAll();
      if (!r.ok) return { ok: false, msg: r.msg };
      const items = r.items.filter(x => x.id !== id);
      if (items.length === r.items.length) {
        return { ok: false, msg: '해당 기록을 찾지 못했습니다.' };
      }
      const w = writeAll(items);
      return w.ok ? { ok: true } : { ok: false, msg: w.msg };
    }

    function clearAll() {
      const w = writeAll([]);
      return w.ok ? { ok: true } : { ok: false, msg: w.msg };
    }

    function toJson(rec) {
      const payload = {
        app: 'stratego-field-protocol',
        kind: FILE_KIND,
        version: 1,
        record: {
          savedAt: rec.savedAt || new Date().toISOString(),
          label: rec.label || '',
          meta: rec.meta || metaOf(rec.state),
          state: rec.state
        }
      };
      return JSON.stringify(payload, null, 2);
    }

    /* 파일에서 가져오기 — 외부 입력이므로 검증을 통과한 **정규화 상태**만 보관한다.
       원본 JSON 을 그대로 저장하면 손상·변조된 값이 이후 복원 경로로 흘러든다. */
    function importJson(text) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        return { ok: false, msg: 'JSON 파일이 아니거나 형식이 깨졌습니다.' };
      }
      const rec = parsed && parsed.record ? parsed.record : parsed;
      if (!rec || typeof rec !== 'object' || !rec.state) {
        return { ok: false, msg: '대국 기록 파일이 아닙니다.' };
      }

      let st = null;
      try {
        st = R.load(rec.state);
      } catch (err) {
        st = null;
      }
      if (!st) {
        return { ok: false, msg: '기록을 읽을 수 없습니다 — 손상되었거나 다른 규칙 버전입니다.' };
      }

      const normalized = JSON.parse(JSON.stringify(R.save(st)));
      const r = readAll();
      if (!r.ok) return { ok: false, msg: r.msg };

      const item = {
        id: newId(),
        savedAt: new Date().toISOString(),
        meta: metaOf(normalized),
        state: normalized
      };
      const items = r.items.concat([item]);
      let dropped = 0;
      while (items.length > MAX_SLOTS) { items.shift(); dropped += 1; }

      const w = writeAll(items);
      if (!w.ok) return { ok: false, msg: w.msg };
      return { ok: true, id: item.id, label: labelOf(item), dropped: dropped };
    }

    return {
      KEY: KEY, MAX_SLOTS: MAX_SLOTS,
      list: list, save: save, get: get, loadState: loadState,
      remove: remove, clearAll: clearAll,
      toJson: toJson, importJson: importJson,
      /* 순수 헬퍼 — 테스트·표시용 */
      labelOf: labelOf, metaOf: metaOf, fileStamp: fileStamp
    };
  }

  SG.Archive = {
    create: create, KEY: KEY, MAX_SLOTS: MAX_SLOTS,
    labelOf: labelOf, metaOf: metaOf, fileStamp: fileStamp
  };
})(typeof window !== 'undefined' ? window : globalThis);
