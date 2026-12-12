/* 排版工具 · 整本导出（封面 + 内页） */
(function (global) {
  'use strict';

  const META_KEY = 'chifan-meta-v1';
  const DB_NAME = 'chifan-book-v1';
  const STORE = 'blobs';
  const SIZES = { A5: [148, 210], B5: [176, 250], A6: [105, 148], B6: [125, 176], SQ15: [150, 150], SQ12: [120, 120], A4: [210, 297], A4L: [297, 210] };

  function toast(msg, ms) {
    if (global.__chifanCover && global.__chifanCover.toast) return global.__chifanCover.toast(msg, ms);
    if (global.__chifanInterior && global.__chifanInterior.toast) return global.__chifanInterior.toast(msg, ms);
    console.log('[排版工具]', msg);
  }

  function loadMeta() {
    try { return JSON.parse(localStorage.getItem(META_KEY) || '{}') || {}; } catch (_) { return {}; }
  }

  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }

  async function idbSet(key, val) {
    const db = await openDB();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = () => res(true);
      tx.onerror = () => rej(tx.error);
    });
  }

  async function idbGet(key) {
    const db = await openDB();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readonly');
      const q = tx.objectStore(STORE).get(key);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  }

  async function saveFile(name, blob) {
    if (global.__chifanCover && global.__chifanCover.saveFile) {
      return global.__chifanCover.saveFile(name, blob);
    }
    const a = document.createElement('a');
    const u = URL.createObjectURL(blob);
    a.href = u; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
    toast('已生成：' + name);
  }

  function canvasToJpeg(canvas, q) {
    return canvas.toDataURL('image/jpeg', q == null ? 0.88 : q);
  }

  function canvasToPngBlob(canvas) {
    return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('png')), 'image/png'));
  }

  function withHiddenIframe(src, work, timeoutMs) {
    timeoutMs = timeoutMs || 90000;
    return new Promise((resolve, reject) => {
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:960px;opacity:0;pointer-events:none;border:0';
      iframe.src = src;
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('加载超时：' + src));
      }, timeoutMs);
      function cleanup() {
        clearTimeout(timer);
        try { iframe.remove(); } catch (_) {}
      }
      iframe.onload = async () => {
        try {
          const w = iframe.contentWindow;
          if (!w) throw new Error('无法访问页面（请用本地服务器打开，不要用 file://）');
          const result = await work(w);
          cleanup();
          resolve(result);
        } catch (err) {
          cleanup();
          reject(err);
        }
      };
      iframe.onerror = () => {
        cleanup();
        reject(new Error('页面加载失败：' + src));
      };
      document.body.appendChild(iframe);
    });
  }

  /** Render full wrap + cropped front/back at given dpi into IndexedDB */
  async function cacheCoverFromLive(dpi, api) {
    api = api || global.__chifanCover;
    if (!api) return false;
    dpi = dpi || 120;
    const g = api.geom();
    const k = dpi / 25.4;
    await Promise.all((api.getLayers() || []).filter(l => l.type === 'text').map(l => api.ensureFont(l)));
    const wrap = api.mkCanvas(Math.max(1, Math.round(g.docW * k)), Math.max(1, Math.round(g.docH * k)));
    const ctx = wrap.getContext('2d');
    api.draw(ctx, k, { full: true, crop: false, slug: 0 });

    const pack = { dpi, size: api.getBook().size, t: Date.now(), W: g.W, H: g.H };
    pack.wrap = wrap.toDataURL('image/png');

    async function cropRegion(key) {
      const r = g.by[key];
      if (!r) return null;
      const c = api.mkCanvas(Math.round(g.W * k), Math.round(g.H * k));
      const x = c.getContext('2d');
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'high';
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      x.drawImage(wrap, r.x0 * k, g.bl * k, r.w * k, g.H * k, 0, 0, g.W * k, g.H * k);
      return c.toDataURL('image/png');
    }
    pack.front = await cropRegion('front');
    pack.back = await cropRegion('back');
    await idbSet('cover', pack);
    return true;
  }

  async function loadCoverCache() {
    return (await idbGet('cover')) || null;
  }

  async function cacheCoverViaIframe(dpi) {
    toast('正在读取封面…', 20000);
    return withHiddenIframe('cover.html?embed=1', async (w) => {
      let n = 0;
      while (!(w.__chifanCover && w.__chifanCover.ready) && n++ < 300) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (!w.__chifanCover) throw new Error('封面未就绪');
      if (typeof w.__chifanCover.waitReady === 'function') await w.__chifanCover.waitReady();
      if (w.ChifanBook && w.ChifanBook.cacheCoverFromLive) {
        await w.ChifanBook.cacheCoverFromLive(dpi);
      } else {
        await cacheCoverFromLive(dpi, w.__chifanCover);
      }
      return true;
    });
  }

  async function ensureCoverCached(dpi) {
    dpi = dpi || 300;
    if (global.__chifanCover) {
      await cacheCoverFromLive(dpi);
      return loadCoverCache();
    }
    let pack = await loadCoverCache();
    if (pack && pack.front && (pack.dpi || 0) >= dpi - 1) return pack;
    await cacheCoverViaIframe(dpi);
    pack = await loadCoverCache();
    if (!pack || !pack.front) throw new Error('封面缓存失败：请先打开封面页点一次「保存」');
    return pack;
  }

  function dataUrlToImage(url) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('封面图解码失败'));
      im.src = url;
    });
  }

  function blankPage(Wmm, Hmm, dpi, label) {
    const k = dpi / 25.4;
    const c = document.createElement('canvas');
    c.width = Math.round(Wmm * k);
    c.height = Math.round(Hmm * k);
    const x = c.getContext('2d');
    x.fillStyle = '#f2efe8';
    x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#999';
    x.font = '14px sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(label || '封面（请先在封面页保存一次）', c.width / 2, c.height / 2);
    return c;
  }

  function imageToCanvas(im) {
    const c = document.createElement('canvas');
    c.width = im.naturalWidth || im.width;
    c.height = im.naturalHeight || im.height;
    c.getContext('2d').drawImage(im, 0, 0);
    return c;
  }

  async function getCoverPages(dpi, includeBack) {
    const pack = await ensureCoverCached(dpi);
    const meta = loadMeta();
    const size = (pack && pack.size) || meta.size || 'A5';
    const [W, H] = SIZES[size] || SIZES.A5;
    const pages = [];
    if (pack && pack.front) {
      pages.push({ name: 'cover-front', canvas: await imageToCanvas(await dataUrlToImage(pack.front)) });
    } else {
      pages.push({ name: 'cover-front', canvas: blankPage(W, H, dpi, '封面正面未缓存') });
    }
    return {
      W, H, size, pack, pages,
      back: pack && pack.back ? await imageToCanvas(await dataUrlToImage(pack.back)) : null
    };
  }

  async function getInteriorSheets(dpi) {
    if (global.__chifanInterior) {
      return global.__chifanInterior.captureSheets(dpi);
    }
    toast('正在加载内页排版…', 20000);
    return captureInteriorViaIframe(dpi);
  }

  function captureInteriorViaIframe(dpi) {
    return withHiddenIframe('interior.html?embed=1', async (w) => {
      let n = 0;
      while (!w.__chifanInterior && n++ < 300) await new Promise(r => setTimeout(r, 100));
      if (!w.__chifanInterior) throw new Error('内页未就绪');
      await w.__chifanInterior.waitReady();
      return w.__chifanInterior.captureSheets(dpi);
    }, 120000);
  }

  function pdfPageSize(W, H) {
    return {
      format: [Math.min(W, H), Math.max(W, H)],
      orientation: W > H ? 'landscape' : 'portrait'
    };
  }

  async function buildPdf(all, W, H) {
    const spec = pdfPageSize(W, H);
    const doc = new global.jspdf.jsPDF({
      unit: 'mm',
      format: spec.format,
      orientation: spec.orientation,
      compress: true
    });
    for (let i = 0; i < all.length; i++) {
      if (i > 0) doc.addPage(spec.format, spec.orientation);
      const pw = doc.internal.pageSize.getWidth();
      const ph = doc.internal.pageSize.getHeight();
      const data = canvasToJpeg(all[i].canvas, 0.88);
      doc.addImage(data, 'JPEG', 0, 0, pw, ph, undefined, 'FAST');
      if (i % 8 === 7) await new Promise(r => setTimeout(r, 0));
    }
    return doc.output('blob');
  }

  function openPdfPreview(blob, preWin) {
    const url = URL.createObjectURL(blob);
    let opened = false;
    const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>整本 PDF 预览</title>'
      + '<style>html,body{margin:0;height:100%;background:#525659}'
      + '.bar{position:fixed;left:0;right:0;top:0;z-index:2;display:flex;gap:12px;align-items:center;padding:8px 12px;'
      + 'background:#323639;color:#fff;font:13px/1.4 sans-serif}'
      + '.bar a{color:#9cdcfe}iframe{position:fixed;left:0;right:0;top:40px;bottom:0;width:100%;height:calc(100% - 40px);border:0;background:#525659}</style></head><body>'
      + '<div class="bar"><span>整本 PDF 预览</span><a href="' + url + '" download="fanmadetool-book.pdf">下载 PDF</a>'
      + '<a href="' + url + '" target="_blank" rel="noopener">新标签打开</a></div>'
      + '<iframe title="PDF" src="' + url + '"></iframe></body></html>';
    try {
      if (preWin && !preWin.closed) {
        try {
          preWin.document.open();
          preWin.document.write(html);
          preWin.document.close();
        } catch (_) {
          try { preWin.location.href = url; } catch (__) {}
        }
        opened = true;
      } else {
        const w = global.open(url, '_blank');
        opened = !!w;
        if (!opened) {
          // 弹窗被拦时仍提供下载
          try {
            const a = document.createElement('a');
            a.href = url; a.download = 'fanmadetool-book.pdf'; a.rel = 'noopener';
            document.body.appendChild(a); a.click(); a.remove();
            opened = true;
          } catch (_) {}
        }
      }
    } catch (_) {}
    // 预览页持有 blob URL，延后释放
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 600000);
    return opened;
  }

  async function collectBookCanvases(dpi, includeBack) {
    const cover = await getCoverPages(dpi, includeBack);
    const sheets = await getInteriorSheets(dpi);
    if (!sheets || !sheets.length) throw new Error('内页没有可导出的页面（请先在内页排好版）');
    const { W, H, size } = cover;
    const all = [];
    all.push({ name: '01-cover-front', label: '封面', canvas: cover.pages[0].canvas });
    sheets.forEach((c, i) => {
      all.push({ name: String(i + 2).padStart(2, '0') + '-page-' + (i + 1), label: 'P' + (i + 1), canvas: c });
    });
    if (includeBack && cover.back) {
      all.push({ name: String(all.length + 1).padStart(2, '0') + '-cover-back', label: '封底', canvas: cover.back });
    }
    return { all, W, H, size };
  }

  async function runExport(kind, dpi, includeBack, opts) {
    opts = opts || {};
    const { all, W, H, size } = await collectBookCanvases(dpi, includeBack);
    const slug = (loadMeta().tTitle || 'fanmadetool').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 40);

    if (kind === 'pdf') {
      const blob = await buildPdf(all, W, H);
      const previewed = opts.preview !== false ? openPdfPreview(blob, opts.previewWin) : false;
      if (opts.download !== false) {
        await saveFile('fanmadetool_book_' + slug + '_' + size + '.pdf', blob);
      }
      return { n: all.length, previewed, blob };
    }
    const zip = new global.JSZip();
    for (const p of all) {
      zip.file(p.name + '.png', await canvasToPngBlob(p.canvas));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    await saveFile('fanmadetool_book_' + slug + '_' + size + '_png.zip', blob);
    return { n: all.length, previewed: false, blob };
  }

  /** 供页面内对话框预览：返回 dataURL 页列表（含封面） */
  async function previewPages(dpi) {
    dpi = dpi || 100;
    const pack = await ensureCoverCached(dpi);
    const pages = [];
    if (pack && pack.front) pages.push({ label: '封面', url: pack.front });
    if (global.__chifanInterior && global.__chifanInterior.getPreviewClones) {
      const clones = global.__chifanInterior.getPreviewClones();
      clones.forEach((c) => pages.push(c));
      return pages;
    }
    const sheets = await getInteriorSheets(dpi);
    sheets.forEach((c, i) => {
      pages.push({ label: 'P' + (i + 1), url: c.toDataURL('image/jpeg', 0.85) });
    });
    return pages;
  }

  async function exportFull(opts) {
    opts = opts || {};
    const kind = opts.kind || 'pdf';
    let dpi = opts.dpi || (kind === 'png' ? 150 : 110);
    const includeBack = opts.includeBack !== false;

    if (kind === 'pdf' && !(global.jspdf && global.jspdf.jsPDF)) {
      toast('PDF 组件未加载（网络受限）。请检查 jsPDF CDN，或改用「整本 PNG」。', 5200);
      return;
    }
    if (kind === 'png' && !global.JSZip) {
      toast('ZIP 组件未加载。请检查 JSZip CDN。', 4200);
      return;
    }

    toast('正在合成整本（封面+内页+封底）…', 60000);
    try {
      const result = await runExport(kind, dpi, includeBack, opts);
      if (kind === 'pdf') {
        toast(result.previewed
          ? ('已打开整本 PDF 预览 · ' + result.n + ' 页（同时已下载）')
          : ('整本 PDF 已生成 · ' + result.n + ' 页（若未弹出预览，请允许弹窗或查看下载文件）'), 6000);
      } else {
        toast('整本导出完成 · ' + result.n + ' 页', 5000);
      }
    } catch (err) {
      console.error(err);
      const msg = (err && err.message) ? String(err.message) : String(err);
      if (dpi > 90 && /memory|canvas|超时|Failed|过大|Quota|html2canvas/i.test(msg)) {
        toast('导出失败，正在以较低清晰度重试…', 4000);
        try {
          const result = await runExport(kind, 90, includeBack, opts);
          toast(kind === 'pdf'
            ? ('整本 PDF 已生成（90dpi）· ' + result.n + ' 页')
            : ('整本导出完成（90dpi）· ' + result.n + ' 页'), 5000);
          return;
        } catch (err2) {
          console.error(err2);
          toast('整本导出失败：' + ((err2 && err2.message) || err2), 7000);
          return;
        }
      }
      let tip = msg;
      if (/file:|无法访问/i.test(msg)) tip = '请用本地服务器打开（不要用 file://），或分别导出封面/内页';
      else if (/封面/i.test(msg)) tip = msg + '。请先打开封面页点「保存」';
      else if (/内页|排版|html2canvas|截图/i.test(msg)) tip = msg + '。请先在内页排好版，建议 Chrome/Edge';
      toast('整本导出失败：' + tip, 7000);
    }
  }

  /** 印厂分包：仅封面整贴 / 仅内页 PDF */
  async function exportPrintPack(which) {
    which = which || 'both';
    if (which === 'cover' || which === 'both') {
      if (global.__chifanCover) {
        const btn = document.getElementById('btnPdf');
        if (btn) btn.click();
        else toast('请在封面页使用「导出封面 PDF」');
      } else {
        toast('请打开封面页导出封面整贴');
      }
    }
    if (which === 'interior' || which === 'both') {
      if (global.__chifanInterior) {
        const btn = document.getElementById('btnPdf');
        if (btn) setTimeout(() => btn.click(), which === 'both' ? 800 : 0);
        else toast('请在内页使用「导出内页 PDF」');
      } else if (which === 'interior') {
        toast('请打开内页导出内页 PDF（打印另存）');
      }
    }
  }

  global.ChifanBook = {
    exportFull,
    exportPrintPack,
    previewPages,
    ensureCoverCached,
    cacheCoverFromLive: (dpi) => cacheCoverFromLive(dpi),
    loadCoverCache,
    loadMeta
  };
})(typeof window !== 'undefined' ? window : globalThis);
