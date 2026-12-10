/* 阅读器：TXT / EPUB / PDF / MOBI / AZW3 渲染与阅读进度记录 */
const Reader = (() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const el = {};
  let book = null;
  let type = '';
  let epub = null;
  let rendition = null;
  let locationsReady = false;
  let toc = [];
  let pdfDoc = null;
  let cleanup = [];
  let saveTimer = null;
  let lastPercent = 0;
  let pendingLocation = null;
  let prefs = { theme: 'paper', fontSize: 18 };
  let onCloseCb = null;

  function loadPrefs() {
    try { Object.assign(prefs, JSON.parse(localStorage.getItem('moku.reader') || '{}')); } catch (e) {}
    if (!['paper', 'sepia', 'dark'].includes(prefs.theme)) prefs.theme = 'paper';
    prefs.fontSize = Math.min(28, Math.max(15, prefs.fontSize || 18));
  }
  function savePrefs() {
    localStorage.setItem('moku.reader', JSON.stringify(prefs));
  }

  function init(opts) {
    loadPrefs();
    el.view = $('readerView');
    el.body = $('readerBody');
    el.title = $('readerTitle');
    el.author = $('readerAuthor');
    el.foot = $('readerFoot');
    el.percent = $('readerPercent');
    el.range = $('readerProgress');
    onCloseCb = opts && opts.onClose;

    $('readerBack').addEventListener('click', () => close());
    $('readerSettings').addEventListener('click', openSettings);
    $('readerToc').addEventListener('click', openToc);

    el.range.addEventListener('input', () => seek(+el.range.value));

    el.body.addEventListener('click', e => {
      if (el.view.hidden) return;
      if (!['txt', 'mobi', 'pdf'].includes(type)) return;
      if (e.target.closest('a')) return;
      const rect = el.body.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const w = rect.width;
      if (x < w * 0.22) scrollScreen(-1);
      else if (x > w * 0.78) scrollScreen(1);
      else toggleChrome();
    });

    window.addEventListener('popstate', () => {
      if (el.view && !el.view.hidden) close();
    });
    document.addEventListener('keydown', e => {
      if (el.view.hidden) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') turn(1);
      if (e.key === 'ArrowLeft') turn(-1);
    });
  }

  function turn(dir) {
    if (type === 'epub' && rendition) dir > 0 ? rendition.next() : rendition.prev();
    else if (['txt', 'mobi', 'pdf'].includes(type)) scrollScreen(dir);
  }

  function scrollScreen(dir) {
    el.body.scrollBy({ top: dir * (el.body.clientHeight - 70), behavior: 'smooth' });
  }

  function toggleChrome() {
    setChrome(el.view.classList.contains('chrome-hidden'));
  }
  function setChrome(show) {
    el.view.classList.toggle('chrome-hidden', !show);
    el.view.classList.toggle('no-chrome', !show);
  }

  function updateFoot(percent) {
    percent = Math.min(100, Math.max(0, percent || 0));
    lastPercent = percent;
    el.percent.textContent = Math.round(percent) + '%';
    el.range.value = Math.round(percent * 10);
  }

  function showError(msg) {
    el.body.classList.remove('no-scroll');
    el.body.innerHTML = '<div class="reader-error"><b>没能打开这本书</b><span>' + esc(msg) + '</span></div>';
  }

  async function open(meta) {
    if (!meta) return;
    book = meta;
    type = (meta.format || '').toLowerCase();
    lastPercent = (meta.progress && meta.progress.percent) || 0;
    pendingLocation = (meta.progress && meta.progress.location) || null;
    locationsReady = false;
    toc = [];

    el.view.hidden = false;
    el.view.className = 'reader theme-' + prefs.theme;
    el.view.style.setProperty('--r-fs', prefs.fontSize + 'px');
    el.title.textContent = meta.title || '未命名';
    el.author.textContent = meta.author || '';
    el.body.className = 'reader-body';
    el.body.scrollTop = 0;
    el.body.innerHTML = '<div class="reader-loading"><span class="spinner"></span><i>正在打开…</i></div>';
    updateFoot(lastPercent);
    setChrome(true);
    if (history.state && history.state.mokuReader) {
      history.replaceState({ mokuReader: 1 }, '');
    } else {
      history.pushState({ mokuReader: 1 }, '');
    }

    try {
      const blob = await DB.getFile(meta.id);
      if (!blob) throw new Error('书籍文件缺失，请重新导入这本书');
      if (type === 'txt') await openTxt(blob);
      else if (type === 'epub') await openEpub(blob, meta);
      else if (type === 'pdf') await openPdf(blob);
      else if (type === 'mobi' || type === 'azw3' || type === 'azw') await openMobi(blob);
      else throw new Error('暂不支持 .' + type + ' 格式');
    } catch (err) {
      showError(err && err.message ? err.message : '未知错误');
    }
  }

  /* ---------- TXT ---------- */
  function decodeText(buf) {
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch (e) {
      try { text = new TextDecoder('gbk').decode(buf); }
      catch (e2) { text = new TextDecoder('utf-8').decode(buf); }
    }
    return text.replace(/^\ufeff/, '');
  }

  async function openTxt(blob) {
    const text = decodeText(await blob.arrayBuffer());
    const div = document.createElement('div');
    div.className = 'reader-text';
    div.textContent = text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').replace(/\n{4,}/g, '\n\n\n');
    el.body.innerHTML = '';
    el.body.appendChild(div);
    bindScroll();
    restoreScroll();
  }

  /* ---------- MOBI / AZW3 ---------- */
  async function openMobi(blob) {
    const res = Mobi.extract(await blob.arrayBuffer());
    const div = document.createElement('div');
    div.className = 'reader-html';
    div.innerHTML = res.html;
    el.body.innerHTML = '';
    el.body.appendChild(div);
    bindScroll();
    restoreScroll();
  }

  /* ---------- EPUB ---------- */
  async function openEpub(blob, meta) {
    if (!window.ePub) throw new Error('EPUB 阅读组件未加载，请刷新页面');
    el.body.classList.add('no-scroll');
    el.body.innerHTML = '';
    const host = document.createElement('div');
    host.className = 'epub-host';
    el.body.appendChild(host);

    epub = ePub(await blob.arrayBuffer());
    rendition = epub.renderTo(host, { width: '100%', height: '100%', flow: 'paginated', spread: 'none' });
    applyEpubTheme();

    rendition.hooks.content.register(contents => {
      const doc = contents.document;
      doc.addEventListener('click', e => {
        if (e.target.closest('a')) return;
        const w = doc.documentElement.clientWidth;
        const x = e.clientX;
        if (x < w * 0.25) rendition.prev();
        else if (x > w * 0.75) rendition.next();
        else toggleChrome();
      });
      let sx = 0, sy = 0, st = 0;
      doc.addEventListener('touchstart', e => {
        const t = e.changedTouches[0]; sx = t.clientX; sy = t.clientY; st = Date.now();
      }, { passive: true });
      doc.addEventListener('touchend', e => {
        const t = e.changedTouches[0];
        const dx = t.clientX - sx, dy = t.clientY - sy, dt = Date.now() - st;
        if (dt < 700 && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          dx < 0 ? rendition.next() : rendition.prev();
        }
      }, { passive: true });
    });

    await epub.ready;
    const startCfi = meta.progress && meta.progress.location;
    await rendition.display(startCfi || undefined);

    epub.loaded.navigation.then(nav => { toc = (nav && nav.toc) || []; }).catch(() => {});
    if (epub.loaded.metadata) {
      epub.loaded.metadata.then(md => {
        if (md && md.title) el.title.textContent = md.title;
        if (md && md.creator) el.author.textContent = md.creator;
      }).catch(() => {});
    }

    rendition.on('relocated', handleEpubLocation);

    epub.locations.generate(1100).then(() => {
      locationsReady = true;
      if (rendition) handleEpubLocation(rendition.currentLocation());
    }).catch(() => {});

    updateFoot(lastPercent);
  }

  function handleEpubLocation(loc) {
    if (!loc || !loc.start) return;
    let pct = 0;
    if (locationsReady && loc.start.cfi) {
      try { pct = epub.locations.percentageFromCfi(loc.start.cfi) * 100; } catch (e) {}
    } else if (loc.start.index != null && epub.spine && epub.spine.length > 1) {
      pct = (loc.start.index / (epub.spine.length - 1)) * 100;
    }
    pendingLocation = loc.start.cfi || pendingLocation;
    updateFoot(pct);
    scheduleSave();
  }

  function applyEpubTheme() {
    if (!rendition) return;
    const map = {
      paper: { bg: '#fbf7ee', fg: '#2b2721' },
      sepia: { bg: '#f2e7d3', fg: '#4a3a28' },
      dark: { bg: '#161a18', fg: '#c5c3ba' }
    };
    const t = map[prefs.theme];
    try {
      rendition.themes.override('color', t.fg);
      rendition.themes.override('background-color', t.bg);
      rendition.themes.fontSize(prefs.fontSize + 'px');
    } catch (e) {}
  }

  /* ---------- PDF ---------- */
  async function openPdf(blob) {
    if (!window.pdfjsLib) throw new Error('PDF 阅读组件未加载，请刷新页面');
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    pdfDoc = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;

    el.body.innerHTML = '';
    const host = document.createElement('div');
    host.className = 'pdf-host';
    el.body.appendChild(host);

    const width = Math.max(200, el.body.clientWidth - 20);
    const first = await pdfDoc.getPage(1);
    const vp0 = first.getViewport({ scale: 1 });
    const ratio = vp0.height / vp0.width;
    const placeholderH = Math.round(width * ratio);

    const holders = [];
    for (let i = 1; i <= pdfDoc.numPages; i++) {
      const d = document.createElement('div');
      d.className = 'pdf-page';
      d.style.height = placeholderH + 'px';
      d.dataset.page = i;
      host.appendChild(d);
      holders.push(d);
    }

    const io = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        renderPdfPage(+en.target.dataset.page, en.target);
        io.unobserve(en.target);
      });
    }, { root: el.body, rootMargin: '900px 0px' });
    holders.forEach(h => io.observe(h));
    cleanup.push(() => io.disconnect());

    bindScroll();
    restoreScroll();
  }

  async function renderPdfPage(n, holder) {
    if (!pdfDoc || holder.dataset.done) return;
    holder.dataset.done = '1';
    try {
      const page = await pdfDoc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      const cssWidth = holder.clientWidth || Math.max(200, el.body.clientWidth - 20);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (cssWidth / vp1.width) * dpr });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.style.width = '100%';
      canvas.style.height = 'auto';
      holder.innerHTML = '';
      holder.appendChild(canvas);
      holder.style.height = 'auto';
      const num = document.createElement('span');
      num.className = 'pdf-num';
      num.textContent = n + ' / ' + pdfDoc.numPages;
      holder.appendChild(num);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    } catch (e) {
      holder.dataset.done = '';
    }
  }

  /* ---------- 滚动进度 ---------- */
  function bindScroll() {
    const fn = throttle(() => {
      const max = el.body.scrollHeight - el.body.clientHeight;
      const pct = max > 0 ? Math.min(100, Math.max(0, el.body.scrollTop / max * 100)) : 100;
      pendingLocation = null;
      updateFoot(pct);
      scheduleSave();
    }, 120);
    el.body.addEventListener('scroll', fn, { passive: true });
    cleanup.push(() => el.body.removeEventListener('scroll', fn));
    fn();
  }

  function restoreScroll() {
    const pct = (book && book.progress && book.progress.percent) || 0;
    if (pct <= 0) { updateFoot(0); return; }
    requestAnimationFrame(() => {
      const max = el.body.scrollHeight - el.body.clientHeight;
      if (max > 0) el.body.scrollTop = max * pct / 100;
      updateFoot(pct);
    });
  }

  function seek(value) {
    const pct = Math.min(100, Math.max(0, value / 10));
    if (type === 'epub') {
      if (locationsReady && epub && rendition) {
        try {
          const cfi = epub.locations.cfiFromPercentage(pct / 100);
          if (cfi) rendition.display(cfi);
        } catch (e) {}
      }
    } else {
      const max = el.body.scrollHeight - el.body.clientHeight;
      if (max > 0) el.body.scrollTop = max * pct / 100;
    }
    updateFoot(pct);
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flushProgress(), 900);
  }

  async function flushProgress() {
    if (!book) return;
    const b = book;
    try {
      const meta = await DB.getBook(b.id);
      if (!meta) return;
      meta.progress = {
        percent: Math.round(lastPercent * 10) / 10,
        location: type === 'epub' ? (pendingLocation || (meta.progress && meta.progress.location) || null) : null,
        updatedAt: Date.now()
      };
      meta.lastReadAt = Date.now();
      await DB.putBook(meta);
      book = meta;
    } catch (e) {}
  }

  function teardown() {
    cleanup.forEach(fn => { try { fn(); } catch (e) {} });
    cleanup = [];
    try { if (pdfDoc) pdfDoc.destroy(); } catch (e) {}
    try { if (epub) epub.destroy(); } catch (e) {}
    pdfDoc = null; epub = null; rendition = null;
    locationsReady = false; toc = [];
    el.body.innerHTML = '';
  }

  async function close() {
    if (!book) return;
    clearTimeout(saveTimer);
    await flushProgress();
    const cb = onCloseCb;
    teardown();
    el.view.hidden = true;
    el.view.classList.remove('chrome-hidden', 'no-chrome');
    book = null; type = '';
    if (cb) cb();
  }

  /* ---------- 目录 / 设置 ---------- */
  function openToc() {
    if (type !== 'epub' || !toc.length) {
      UI.toast('这本书暂时没有可用目录');
      return;
    }
    const items = [];
    const walk = (list, depth) => {
      (list || []).forEach(it => {
        if (it.label && it.href) items.push({ label: it.label.trim(), href: it.href, depth });
        if (it.subitems && it.subitems.length) walk(it.subitems, depth + 1);
      });
    };
    walk(toc, 0);
    const html = '<div class="sheet-title">目录</div><div class="toc-list">' +
      items.map((it, i) => '<button class="toc-item" data-i="' + i + '" style="padding-left:' + (8 + it.depth * 14) + 'px">' + esc(it.label) + '</button>').join('') +
      '</div>';
    UI.openSheet(html, body => {
      body.querySelectorAll('.toc-item').forEach(btn => {
        btn.addEventListener('click', () => {
          const it = items[+btn.dataset.i];
          UI.closeSheet();
          if (it && rendition) rendition.display(it.href);
        });
      });
    });
  }

  function openSettings() {
    const html = '' +
      '<div class="sheet-title">阅读设置</div>' +
      '<div class="setting-block"><h4>字号</h4>' +
        '<div class="font-stepper"><button type="button" data-step="-1">−</button><span class="val" id="fsVal">' + prefs.fontSize + ' px</span><button type="button" data-step="1">＋</button></div>' +
      '</div>' +
      '<div class="setting-block"><h4>背景</h4>' +
        '<div class="theme-opts">' +
          '<button type="button" data-theme="paper" class="' + (prefs.theme === 'paper' ? 'active' : '') + '"><span class="swatch t-paper"></span>纸白</button>' +
          '<button type="button" data-theme="sepia" class="' + (prefs.theme === 'sepia' ? 'active' : '') + '"><span class="swatch t-sepia"></span>米黄</button>' +
          '<button type="button" data-theme="dark" class="' + (prefs.theme === 'dark' ? 'active' : '') + '"><span class="swatch t-dark"></span>夜间</button>' +
        '</div>' +
      '</div>';

    UI.openSheet(html, body => {
      body.querySelectorAll('[data-step]').forEach(btn => {
        btn.addEventListener('click', () => {
          const next = prefs.fontSize + Number(btn.dataset.step);
          prefs.fontSize = Math.min(28, Math.max(15, next));
          savePrefs();
          applyPrefs();
          body.querySelector('#fsVal').textContent = prefs.fontSize + ' px';
        });
      });
      body.querySelectorAll('[data-theme]').forEach(btn => {
        btn.addEventListener('click', () => {
          prefs.theme = btn.dataset.theme;
          savePrefs();
          applyPrefs();
          body.querySelectorAll('[data-theme]').forEach(b => b.classList.toggle('active', b === btn));
        });
      });
    });
  }

  function applyPrefs() {
    el.view.classList.remove('theme-paper', 'theme-sepia', 'theme-dark');
    el.view.classList.add('theme-' + prefs.theme);
    el.view.style.setProperty('--r-fs', prefs.fontSize + 'px');
    if (type === 'epub') {
      applyEpubTheme();
    } else if (el.body.scrollHeight > el.body.clientHeight) {
      const pct = lastPercent;
      requestAnimationFrame(() => {
        const max = el.body.scrollHeight - el.body.clientHeight;
        el.body.scrollTop = max * pct / 100;
        updateFoot(pct);
      });
    }
  }

  function throttle(fn, wait) {
    let last = 0, timer = null;
    return function () {
      const now = Date.now();
      const left = wait - (now - last);
      if (left <= 0) {
        last = now;
        fn();
      } else if (!timer) {
        timer = setTimeout(() => { timer = null; last = Date.now(); fn(); }, left);
      }
    };
  }

  return { init, open, close };
})();