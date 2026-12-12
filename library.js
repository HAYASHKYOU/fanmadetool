/* 吃饭排版 · 书库：把当前内页和封面存成多本，之后打开继续改 */
(function (global) {
  'use strict';

  const INDEX_KEY = 'chifan-library-index-v1';
  const LIB_DB = 'chifan-library-v1';
  const LIB_STORE = 'books';
  const LS_INTERIOR = 'chifan-interior-v1';
  const LS_META = 'chifan-meta-v1';
  const LS_COVER_SNAP = 'chifan-cover-snap-v1';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtTime(t) {
    const d = new Date(t || Date.now());
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function loadIndex() {
    try {
      const a = JSON.parse(localStorage.getItem(INDEX_KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (_) { return []; }
  }
  function saveIndex(list) {
    localStorage.setItem(INDEX_KEY, JSON.stringify(list));
  }
  function suggestName() {
    try {
      const o = JSON.parse(localStorage.getItem(LS_INTERIOR) || 'null');
      const t = o && o.S && String(o.S.tTitle || '').trim();
      if (t) return t;
    } catch (_) {}
    try {
      const m = JSON.parse(localStorage.getItem(LS_META) || '{}');
      const t = String(m.tTitle || '').trim();
      if (t) return t;
    } catch (_) {}
    return '';
  }

  function openDb(name, storeName) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(name);
      r.onupgradeneeded = () => {
        if (storeName && !r.result.objectStoreNames.contains(storeName)) r.result.createObjectStore(storeName);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('无法打开本地库'));
    });
  }
  function reqDone(req) {
    return new Promise((res, rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  function txDone(tx) {
    return new Promise((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error || new Error('读写失败'));
      tx.onabort = () => rej(tx.error || new Error('写入中断'));
    });
  }
  async function withStore(dbName, storeName, mode, fn) {
    const db = await openDb(dbName, storeName);
    try {
      if (!db.objectStoreNames.contains(storeName)) return null;
      const tx = db.transaction(storeName, mode);
      const done = txDone(tx);
      const result = await fn(tx.objectStore(storeName));
      await done;
      return result;
    } finally {
      try { db.close(); } catch (_) {}
    }
  }
  function readKeys(dbName, storeName, keys) {
    return withStore(dbName, storeName, 'readonly', store => Promise.all(keys.map(k => reqDone(store.get(k)))));
  }
  function writeKeys(dbName, storeName, pairs) {
    return withStore(dbName, storeName, 'readwrite', store => {
      pairs.forEach(([k, v]) => {
        if (v == null) store.delete(k);
        else store.put(v, k);
      });
    });
  }

  function openLib() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(LIB_DB, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(LIB_STORE)) r.result.createObjectStore(LIB_STORE);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error || new Error('书库打不开'));
    });
  }
  async function libPut(rec) {
    const db = await openLib();
    try {
      const tx = db.transaction(LIB_STORE, 'readwrite');
      const done = txDone(tx);
      tx.objectStore(LIB_STORE).put(rec, rec.id);
      await done;
    } finally { try { db.close(); } catch (_) {} }
  }
  async function libGet(id) {
    const db = await openLib();
    try {
      const tx = db.transaction(LIB_STORE, 'readonly');
      const done = txDone(tx);
      const rec = await reqDone(tx.objectStore(LIB_STORE).get(id));
      await done;
      return rec || null;
    } finally { try { db.close(); } catch (_) {} }
  }
  async function libDel(id) {
    const db = await openLib();
    try {
      const tx = db.transaction(LIB_STORE, 'readwrite');
      const done = txDone(tx);
      tx.objectStore(LIB_STORE).delete(id);
      await done;
    } finally { try { db.close(); } catch (_) {} }
  }

  function armSkip() {
    global.__chifanSkipPersist = true;
    try {
      const app = global.ChifanApp;
      if (!app) return;
      const iw = app.getInterior && app.getInterior();
      const cw = app.getCover && app.getCover();
      if (iw) iw.__chifanSkipPersist = true;
      if (cw) cw.__chifanSkipPersist = true;
    } catch (_) {}
  }
  async function flushLive() {
    const jobs = [];
    const push = w => {
      try {
        if (w && w.__chifanInterior && w.__chifanInterior.saveNow) jobs.push(Promise.resolve(w.__chifanInterior.saveNow(true)));
        if (w && w.__chifanCover && w.__chifanCover.saveNow) jobs.push(Promise.resolve(w.__chifanCover.saveNow(true)));
      } catch (_) {}
    };
    push(global);
    try {
      if (global.ChifanApp) {
        push(global.ChifanApp.getInterior && global.ChifanApp.getInterior());
        push(global.ChifanApp.getCover && global.ChifanApp.getCover());
      }
    } catch (_) {}
    await Promise.all(jobs);
  }

  async function snapshot(name, id) {
    await flushLive();
    const assets = await readKeys('chifan-assets-v1', 'kv', ['imgs', 'blanks', 'bgImgs', 'bgActive']);
    const coverRows = await readKeys('chifan-cover-full-v1', 'kv', ['project']);
    let coverCache = null;
    try {
      const cacheRows = await readKeys('chifan-book-v1', 'blobs', ['cover']);
      coverCache = cacheRows ? cacheRows[0] : null;
    } catch (_) {}
    let interior = null;
    try { interior = JSON.parse(localStorage.getItem(LS_INTERIOR) || 'null'); } catch (_) {}
    let meta = null;
    try { meta = JSON.parse(localStorage.getItem(LS_META) || 'null'); } catch (_) {}
    let coverSnap = null;
    try { coverSnap = localStorage.getItem(LS_COVER_SNAP); } catch (_) {}
    const title = (interior && interior.S && interior.S.tTitle) || (meta && meta.tTitle) || '';
    const size = (interior && interior.S && interior.S.size) || (meta && meta.size) || '';
    return {
      id: id || ('b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      name: name || title || '未命名',
      savedAt: Date.now(),
      title: String(title || ''),
      size: String(size || ''),
      interior,
      meta,
      coverSnap,
      assets: {
        imgs: assets && Array.isArray(assets[0]) ? assets[0] : [],
        blanks: assets && Array.isArray(assets[1]) ? assets[1] : [],
        bgImgs: assets && Array.isArray(assets[2]) ? assets[2] : [],
        bgActive: assets && typeof assets[3] === 'number' ? assets[3] : 0
      },
      coverProject: coverRows ? coverRows[0] : null,
      coverCache: coverCache || null
    };
  }

  async function storeRecord(rec) {
    try {
      await libPut(rec);
    } catch (err) {
      if (!rec.coverCache) throw err;
      rec = Object.assign({}, rec, { coverCache: null });
      await libPut(rec);
    }
    const list = loadIndex().filter(x => x.id !== rec.id);
    list.unshift({ id: rec.id, name: rec.name, savedAt: rec.savedAt, title: rec.title, size: rec.size });
    saveIndex(list);
    return rec;
  }

  function applyLocal(rec) {
    if (rec.interior) localStorage.setItem(LS_INTERIOR, JSON.stringify(rec.interior));
    else localStorage.removeItem(LS_INTERIOR);
    if (rec.meta) localStorage.setItem(LS_META, JSON.stringify(rec.meta));
    else localStorage.removeItem(LS_META);
    if (rec.coverSnap) localStorage.setItem(LS_COVER_SNAP, rec.coverSnap);
    else localStorage.removeItem(LS_COVER_SNAP);
  }
  async function applyIdb(rec) {
    const a = rec.assets || {};
    await writeKeys('chifan-assets-v1', 'kv', [
      ['imgs', Array.isArray(a.imgs) ? a.imgs : []],
      ['blanks', Array.isArray(a.blanks) ? a.blanks : []],
      ['bgImgs', Array.isArray(a.bgImgs) ? a.bgImgs : []],
      ['bgActive', typeof a.bgActive === 'number' ? a.bgActive : 0]
    ]);
    await writeKeys('chifan-cover-full-v1', 'kv', [['project', rec.coverProject || null]]);
    try {
      await writeKeys('chifan-book-v1', 'blobs', [['cover', rec.coverCache || null]]);
    } catch (_) {}
  }
  function reloadSurfaces() {
    try {
      if (global.ChifanApp && global.ChifanApp.reloadAfterLibrary) {
        global.ChifanApp.reloadAfterLibrary();
        return;
      }
    } catch (_) {}
    location.reload();
  }

  function ensureDialog() {
    if (document.getElementById('chifanLib')) return;
    const style = document.createElement('style');
    style.textContent = [
      '#chifanLib{border:0;padding:0;background:transparent;max-width:none}',
      '#chifanLib::backdrop{background:rgba(24,34,48,.35)}',
      '.chifan-lib{width:min(520px,92vw);background:#fff;color:var(--ink,#18222f);border-radius:16px;box-shadow:0 18px 50px rgba(24,34,48,.18);padding:18px 18px 14px;font:14px/1.5 var(--ui,system-ui,sans-serif)}',
      '.chifan-lib h2{margin:0 0 4px;font-size:18px}',
      '.chifan-lib .lib-note{margin:0 0 12px;color:var(--mut,#5c6b7a);font-size:13px}',
      '.chifan-lib .lib-save{display:flex;gap:8px;align-items:center;margin-bottom:12px}',
      '.chifan-lib .lib-save input{flex:1;min-width:0;border:1px solid var(--rule,#d5dde6);border-radius:10px;padding:8px 10px;font:inherit}',
      '.chifan-lib .lib-list{list-style:none;margin:0;padding:0;max-height:min(46vh,420px);overflow:auto;display:flex;flex-direction:column;gap:8px}',
      '.chifan-lib .lib-item{border:1px solid var(--rule,#d5dde6);border-radius:12px;padding:10px 12px;display:flex;gap:10px;align-items:center;justify-content:space-between}',
      '.chifan-lib .lib-item b{display:block;font-size:14px}',
      '.chifan-lib .lib-item span{display:block;color:var(--mut,#5c6b7a);font-size:12px}',
      '.chifan-lib .lib-ops{display:flex;gap:6px;flex:none}',
      '.chifan-lib .lib-empty{margin:8px 0 12px;color:var(--mut,#5c6b7a);font-size:13px}',
      '.chifan-lib .lib-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:12px}',
      '.chifan-lib .lib-status{color:var(--mut,#5c6b7a);font-size:12px;min-height:1.2em}'
    ].join('');
    document.head.appendChild(style);
    const dlg = document.createElement('dialog');
    dlg.id = 'chifanLib';
    dlg.innerHTML = [
      '<div class="chifan-lib">',
      '<h2>书库</h2>',
      '<p class="lib-note">把现在这份内页和封面存成一本。之后从这里打开，就不用重做。</p>',
      '<div class="lib-save">',
      '<input id="chifanLibName" type="text" maxlength="40" placeholder="书名，例如：夏日集" aria-label="书名">',
      '<button type="button" class="btn primary sm" id="chifanLibSave">保存当前本子</button>',
      '</div>',
      '<div class="lib-empty" id="chifanLibEmpty" hidden>还没有存过本子。</div>',
      '<ul class="lib-list" id="chifanLibList"></ul>',
      '<div class="lib-foot">',
      '<div class="lib-status" id="chifanLibStatus"></div>',
      '<button type="button" class="btn ghost sm" id="chifanLibClose">关闭</button>',
      '</div></div>'
    ].join('');
    document.body.appendChild(dlg);
    dlg.querySelector('#chifanLibClose').onclick = () => dlg.close();
    dlg.querySelector('#chifanLibSave').onclick = () => saveNew();
    dlg.querySelector('#chifanLibList').onclick = onListClick;
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  }

  function setStatus(msg) {
    const el = document.getElementById('chifanLibStatus');
    if (el) el.textContent = msg || '';
  }
  function renderList() {
    const list = loadIndex().slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    const ul = document.getElementById('chifanLibList');
    const empty = document.getElementById('chifanLibEmpty');
    if (!ul) return;
    if (empty) empty.hidden = list.length > 0;
    ul.innerHTML = list.map(it => {
      const meta = [it.size || '', fmtTime(it.savedAt)].filter(Boolean).join(' · ');
      return '<li class="lib-item"><div><b>' + esc(it.name || '未命名') + '</b><span>' + esc(meta) + '</span></div>' +
        '<div class="lib-ops">' +
        '<button type="button" class="btn primary sm" data-lib-open="' + esc(it.id) + '">打开</button>' +
        '<button type="button" class="btn ghost sm" data-lib-overwrite="' + esc(it.id) + '">覆盖</button>' +
        '<button type="button" class="btn ghost sm" data-lib-del="' + esc(it.id) + '">删除</button>' +
        '</div></li>';
    }).join('');
  }
  function openDialog() {
    try {
      if (global.parent && global.parent !== global && global.parent.ChifanLibrary && global.parent.ChifanLibrary !== api) {
        global.parent.ChifanLibrary.open();
        return;
      }
    } catch (_) {}
    ensureDialog();
    const input = document.getElementById('chifanLibName');
    if (input && !input.value.trim()) input.value = suggestName();
    setStatus('');
    renderList();
    const dlg = document.getElementById('chifanLib');
    if (dlg.showModal) dlg.showModal();
    else dlg.setAttribute('open', '');
    if (input) input.focus();
  }

  async function saveNew() {
    const input = document.getElementById('chifanLibName');
    const btn = document.getElementById('chifanLibSave');
    const name = (input && input.value.trim()) || suggestName() || '未命名';
    if (btn) btn.disabled = true;
    setStatus('正在保存…');
    try {
      const rec = await storeRecord(await snapshot(name));
      if (input) input.value = rec.name;
      renderList();
      setStatus('已存入书库：「' + rec.name + '」');
    } catch (err) {
      setStatus('保存失败：' + ((err && err.message) || '存储空间不足'));
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function overwrite(id) {
    const prev = loadIndex().find(x => x.id === id);
    const name = (prev && prev.name) || '未命名';
    if (!confirm('用当前内页和封面覆盖「' + name + '」？')) return;
    setStatus('正在覆盖…');
    try {
      await storeRecord(await snapshot(name, id));
      renderList();
      setStatus('已覆盖：「' + name + '」');
    } catch (err) {
      setStatus('覆盖失败：' + ((err && err.message) || '存储空间不足'));
    }
  }
  async function openBook(id) {
    const prev = loadIndex().find(x => x.id === id);
    const name = (prev && prev.name) || '这本';
    if (!confirm('打开「' + name + '」会替换当前正在做的内页和封面。确定打开？')) return;
    setStatus('正在打开…');
    try {
      const rec = await libGet(id);
      if (!rec) {
        setStatus('这本书的内容找不到了');
        return;
      }
      armSkip();
      applyLocal(rec);
      await applyIdb(rec);
      const dlg = document.getElementById('chifanLib');
      if (dlg && dlg.close) dlg.close();
      reloadSurfaces();
    } catch (err) {
      setStatus('打开失败：' + ((err && err.message) || err));
    }
  }
  async function removeBook(id) {
    const prev = loadIndex().find(x => x.id === id);
    const name = (prev && prev.name) || '这本';
    if (!confirm('从书库删除「' + name + '」？当前正在编辑的内容不会动。')) return;
    try {
      await libDel(id);
      saveIndex(loadIndex().filter(x => x.id !== id));
      renderList();
      setStatus('已删除');
    } catch (err) {
      setStatus('删除失败：' + ((err && err.message) || err));
    }
  }
  function onListClick(e) {
    const t = e.target.closest('[data-lib-open],[data-lib-overwrite],[data-lib-del]');
    if (!t) return;
    if (t.dataset.libOpen) openBook(t.dataset.libOpen);
    else if (t.dataset.libOverwrite) overwrite(t.dataset.libOverwrite);
    else if (t.dataset.libDel) removeBook(t.dataset.libDel);
  }

  function bindButtons() {
    document.querySelectorAll('#btnLibrary').forEach(btn => {
      if (btn.dataset.libBound) return;
      btn.dataset.libBound = '1';
      btn.addEventListener('click', openDialog);
    });
  }

  const api = { open: openDialog, save: saveNew };
  global.ChifanLibrary = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindButtons);
  else bindButtons();
})(window);
