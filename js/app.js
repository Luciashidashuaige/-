/* 墨库应用主逻辑：登录、书架、书城、导入、备份 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const uid = () => 'b_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const ALLOWED = ['txt', 'epub', 'pdf', 'mobi', 'azw3', 'azw'];

  const state = {
    user: null,
    books: [],
    view: 'shelf',
    shelfQuery: '',
    storeQuery: '',
    storeCat: '全部',
    sort: 'recent'
  };

  let authMode = 'login';
  let toastTimer = null;

  /* ---------- 通用 UI ---------- */
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function openSheet(html, setup) {
    $('sheetBody').innerHTML = html;
    $('sheetMask').hidden = false;
    document.body.style.overflow = 'hidden';
    if (setup) setup($('sheetBody'));
  }

  function closeSheet() {
    $('sheetMask').hidden = true;
    $('sheetBody').innerHTML = '';
    document.body.style.overflow = '';
  }

  window.UI = { toast, openSheet, closeSheet };

  function fmtSize(n) {
    if (!n) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  function fmtDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
  }

  /* ---------- 启动 ---------- */
  document.addEventListener('DOMContentLoaded', boot);

  async function boot() {
    Reader.init({ onClose: onReaderClosed });
    bindAuth();
    bindTabs();
    bindShelf();
    bindStore();
    bindMe();
    bindSheet();
    bindImport();

    const acc = await Auth.restore();
    if (acc) enterApp(acc);
    else showAuth();

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  function showAuth() {
    $('authView').hidden = false;
    $('mainView').hidden = true;
  }

  async function enterApp(acc) {
    state.user = acc;
    $('authView').hidden = true;
    $('mainView').hidden = false;
    await loadBooks();
    renderAll();
    switchView('shelf');
  }

  async function loadBooks() {
    state.books = await DB.listBooks(state.user.id);
  }

  /* ---------- 登录 ---------- */
  function bindAuth() {
    document.querySelectorAll('#authSeg .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => setAuthMode(btn.dataset.mode));
    });
    $('authSubmit').addEventListener('click', submitAuth);
    ['authEmail', 'authPass', 'authName'].forEach(id => {
      $(id).addEventListener('keydown', e => { if (e.key === 'Enter') submitAuth(); });
    });
  }

  function setAuthMode(mode) {
    authMode = mode;
    document.querySelectorAll('#authSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    $('nameField').hidden = mode !== 'register';
    $('authSubmit').textContent = mode === 'login' ? '登录' : '创建书库';
    $('authNote').textContent = mode === 'login'
      ? '第一次使用？切换到「注册」，立刻创建你的私人书库。'
      : '注册后，书籍与阅读进度会保存在你的账号书库中。';
    $('authPass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  }

  async function submitAuth() {
    const email = $('authEmail').value;
    const password = $('authPass').value;
    const name = $('authName').value;
    const btn = $('authSubmit');
    btn.disabled = true;
    btn.textContent = '请稍候…';
    try {
      const acc = authMode === 'login'
        ? await Auth.login({ email, password })
        : await Auth.register({ email, password, name });
      await enterApp(acc);
      toast(authMode === 'login' ? '欢迎回来' : '书库已创建，开始藏书吧');
      $('authPass').value = '';
    } catch (e) {
      toast(e && e.message ? e.message : '操作失败，请重试');
    } finally {
      btn.disabled = false;
      btn.textContent = authMode === 'login' ? '登录' : '创建书库';
    }
  }

  /* ---------- 导航 ---------- */
  function bindTabs() {
    document.querySelectorAll('.tab').forEach(tab => {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    });
    $('userAvatar').addEventListener('click', () => switchView('me'));
  }

  function switchView(view) {
    state.view = view;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === view));
    ['shelf', 'store', 'me'].forEach(v => { $('page-' + v).hidden = v !== view; });
    const titles = { shelf: ['书架', '把书收进来，慢慢读'], store: ['墨库', '公版好书，免费入架'], me: ['我的', '账号与数据'] };
    $('pageTitle').textContent = titles[view][0];
    $('pageSub').textContent = titles[view][1];
    $('fabImport').hidden = view !== 'shelf';
    window.scrollTo({ top: 0 });
  }

  /* ---------- 书架 ---------- */
  function bindShelf() {
    $('shelfSearch').addEventListener('input', e => {
      state.shelfQuery = e.target.value;
      renderShelf();
    });
    $('sortBtn').addEventListener('click', () => {
      state.sort = state.sort === 'recent' ? 'title' : 'recent';
      renderShelf();
    });
    $('emptyImport').addEventListener('click', () => $('filePicker').click());
    $('emptyStore').addEventListener('click', () => switchView('store'));
    $('fabImport').addEventListener('click', openImportSheet);
  }

  function renderShelf() {
    const q = state.shelfQuery.trim().toLowerCase();
    let list = state.books.slice();
    if (q) {
      list = list.filter(b =>
        (b.title || '').toLowerCase().includes(q) ||
        (b.author || '').toLowerCase().includes(q)
      );
    }
    if (state.sort === 'title') list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh'));

    $('shelfStats').textContent = '共 ' + state.books.length + ' 本 · ' + (state.sort === 'title' ? '按书名' : '最近阅读');
    $('sortBtn').textContent = state.sort === 'title' ? '按书名' : '最近阅读';

    const grid = $('shelfGrid');
    grid.innerHTML = '';
    const empty = $('shelfEmpty');

    if (!list.length) {
      grid.hidden = true;
      empty.hidden = false;
      const noBooks = state.books.length === 0;
      empty.querySelector('h3').textContent = noBooks ? '书架还空着' : '没有找到这本书';
      empty.querySelector('p').innerHTML = noBooks
        ? '从手机或电脑导入 TXT、EPUB、PDF、MOBI、AZW3，<br>或去墨库挑一本公版好书。'
        : '换个关键词试试，或去墨库看看新书。';
      return;
    }

    grid.hidden = false;
    empty.hidden = true;

    list.forEach((book, i) => {
      const card = createBookCard(book);
      card.style.animationDelay = Math.min(i * 20, 240) + 'ms';
      grid.appendChild(card);
    });
  }

  function createBookCard(book) {
    const card = document.createElement('div');
    card.className = 'book-card';

    const cover = document.createElement('div');
    cover.className = 'cover';
    const tone = toneFor(book.title + book.id);
    cover.style.background = 'linear-gradient(155deg,' + tone[0] + ',' + tone[1] + ')';

    const title = document.createElement('div');
    title.className = 'cover-title';
    title.textContent = book.title || '未命名';

    const bottom = document.createElement('div');
    bottom.className = 'cover-bottom';
    const fmt = document.createElement('span');
    fmt.className = 'cover-format';
    fmt.textContent = (book.format || '').toUpperCase();
    bottom.appendChild(fmt);

    cover.appendChild(title);
    cover.appendChild(bottom);

    const pct = (book.progress && book.progress.percent) || 0;
    const bar = document.createElement('div');
    bar.className = 'book-progress';
    const fill = document.createElement('i');
    fill.style.width = Math.min(100, pct) + '%';
    bar.appendChild(fill);
    cover.appendChild(bar);

    const meta = document.createElement('div');
    meta.className = 'book-meta';
    const b = document.createElement('b');
    b.textContent = book.title || '未命名';
    const s = document.createElement('span');
    s.textContent = pct > 0 ? '已读 ' + Math.round(pct) + '%' : (book.author || fmtSize(book.size) || '未开始');
    meta.appendChild(b);
    meta.appendChild(s);

    card.appendChild(cover);
    card.appendChild(meta);

    card.addEventListener('click', () => {
      if (card._suppressClick) { card._suppressClick = false; return; }
      openBook(book);
    });
    bindLongPress(card, () => openBookActions(book));
    return card;
  }

  function bindLongPress(el, cb) {
    let timer = null;
    const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
    el.addEventListener('pointerdown', () => {
      clear();
      timer = setTimeout(() => {
        timer = null;
        el._suppressClick = true;
        if (navigator.vibrate) navigator.vibrate(12);
        cb();
      }, 520);
    });
    el.addEventListener('pointermove', clear);
    el.addEventListener('pointerup', clear);
    el.addEventListener('pointercancel', clear);
    el.addEventListener('pointerleave', clear);
  }

  function openBook(book) {
    Reader.open(book);
  }

  async function onReaderClosed() {
    if (!state.user) return;
    await loadBooks();
    renderAll();
  }

  function openBookActions(book) {
    const pct = Math.round((book.progress && book.progress.percent) || 0);
    const html =
      '<div class="sheet-title">' + esc(book.title) + '</div>' +
      '<button class="sheet-row" data-act="read"><span class="ico">读</span><span class="txt"><b>继续阅读</b><i>已读 ' + pct + '%</i></span><span class="chev">›</span></button>' +
      '<button class="sheet-row" data-act="rename"><span class="ico">改</span><span class="txt"><b>修改书名</b><i>当前：' + esc(book.title) + '</i></span><span class="chev">›</span></button>' +
      '<button class="sheet-row" data-act="export"><span class="ico">出</span><span class="txt"><b>导出原文件</b><i>把原始格式文件保存到本机</i></span><span class="chev">›</span></button>' +
      '<button class="sheet-row sheet-danger" data-act="delete"><span class="ico">删</span><span class="txt"><b>删除这本书</b><i>同时移除阅读进度</i></span><span class="chev">›</span></button>' +
      '<p class="me-foot">' + (book.format || '').toUpperCase() + ' · ' + fmtSize(book.size) + ' · 加入于 ' + fmtDate(book.addedAt) + '</p>';

    openSheet(html, body => {
      body.querySelector('[data-act="read"]').addEventListener('click', () => {
        closeSheet();
        openBook(book);
      });
      body.querySelector('[data-act="rename"]').addEventListener('click', async () => {
        closeSheet();
        const name = prompt('修改书名', book.title);
        if (!name || !name.trim()) return;
        const meta = await DB.getBook(book.id);
        if (!meta) return;
        meta.title = name.trim().slice(0, 80);
        await DB.putBook(meta);
        await loadBooks();
        renderAll();
        toast('书名已更新');
      });
      body.querySelector('[data-act="export"]').addEventListener('click', () => {
        closeSheet();
        exportRawBooks([book]);
      });
      body.querySelector('[data-act="delete"]').addEventListener('click', async () => {
        closeSheet();
        if (!confirm('确定删除《' + book.title + '》吗？删除后需要重新导入。')) return;
        await DB.deleteBook(book.id);
        await loadBooks();
        renderAll();
        toast('已删除');
      });
    });
  }

  /* ---------- 墨库 ---------- */
  function bindStore() {
    $('storeSearch').addEventListener('input', e => {
      state.storeQuery = e.target.value;
      renderStore();
    });
  }

  function renderStore() {
    const chips = $('storeChips');
    chips.innerHTML = '';
    Catalog.categories.forEach(cat => {
      const btn = document.createElement('button');
      btn.className = 'chip' + (state.storeCat === cat ? ' active' : '');
      btn.type = 'button';
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        state.storeCat = cat;
        renderStore();
      });
      chips.appendChild(btn);
    });

    const q = state.storeQuery.trim().toLowerCase();
    const list = Catalog.books.filter(item => {
      const okCat = state.storeCat === '全部' || item.category === state.storeCat;
      const okQ = !q || item.title.toLowerCase().includes(q) || item.author.toLowerCase().includes(q);
      return okCat && okQ;
    });

    const wrap = $('storeList');
    wrap.innerHTML = '';
    if (!list.length) {
      wrap.innerHTML = '<p class="store-note">没有找到相关书籍，换个关键词试试。</p>';
      return;
    }

    list.forEach(item => {
      const owned = state.books.find(b => b.sourceId === item.id);
      const row = document.createElement('div');
      row.className = 'store-item';

      const cover = document.createElement('div');
      cover.className = 'cover';
      const tone = toneFor(item.title);
      cover.style.background = 'linear-gradient(155deg,' + tone[0] + ',' + tone[1] + ')';
      const t = document.createElement('div');
      t.className = 'cover-title';
      t.textContent = item.title;
      cover.appendChild(t);

      const info = document.createElement('div');
      info.className = 'store-info';
      info.innerHTML = '<b>' + esc(item.title) + '</b>' +
        '<span class="author">' + esc(item.author) + '</span>' +
        '<span class="desc">' + esc(item.desc) + '</span>' +
        '<span class="tagline">' + esc(item.category) + ' · ' + fmtSize(item.size) + '</span>';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'store-btn' + (owned ? ' done' : '');
      btn.textContent = owned ? ((owned.progress && owned.progress.percent > 0) ? '继续阅读' : '已在书架') : '免费下载';
      btn.addEventListener('click', () => {
        if (owned) { openBook(owned); return; }
        downloadStoreBook(item, btn);
      });

      row.appendChild(cover);
      row.appendChild(info);
      row.appendChild(btn);
      wrap.appendChild(row);
    });
  }

  async function downloadStoreBook(item, btn) {
    btn.disabled = true;
    btn.textContent = '下载中…';
    try {
      const res = await fetch(item.file);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      const meta = {
        id: uid(),
        accountId: state.user.id,
        title: item.title,
        author: item.author,
        format: item.format,
        size: blob.size,
        addedAt: Date.now(),
        lastReadAt: 0,
        progress: { percent: 0, location: null, updatedAt: 0 },
        source: 'store',
        sourceId: item.id
      };
      await DB.putBook(meta);
      await DB.putFile(meta.id, blob);
      state.books.unshift(meta);
      renderAll();
      toast('《' + item.title + '》已加入书架');
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '重试';
      toast('下载失败，请检查网络后重试');
    }
  }

  /* ---------- 我的 ---------- */
  function bindMe() {
    $('meMenu').addEventListener('click', e => {
      const item = e.target.closest('.menu-item');
      if (!item) return;
      const action = item.dataset.action;
      if (action === 'export') openExportSheet();
      else if (action === 'import-backup') $('backupPicker').click();
      else if (action === 'import-file') $('filePicker').click();
      else if (action === 'about') openAbout();
    });
    $('logoutBtn').addEventListener('click', () => {
      if (!confirm('退出登录后，书籍仍保留在账号书库中，重新登录即可看到。确定退出？')) return;
      Auth.logout();
      location.reload();
    });
  }

  function renderMe() {
    const name = state.user.name || state.user.email.split('@')[0];
    $('meName').textContent = name;
    $('meEmail').textContent = state.user.email;
    const letter = (name[0] || '墨').toUpperCase();
    $('meAvatar').textContent = letter;
    $('userAvatar').textContent = letter;

    const total = state.books.length;
    const reading = state.books.filter(b => b.progress && b.progress.percent > 0 && b.progress.percent < 98).length;
    const done = state.books.filter(b => b.progress && b.progress.percent >= 98).length;
    $('statBooks').textContent = total;
    $('statReading').textContent = reading;
    $('statDone').textContent = done;
  }

  function openAbout() {
    openSheet(
      '<div class="sheet-title">关于墨库</div>' +
      '<div style="font-size:13px;line-height:1.9;color:#5c5548">' +
      '<p><b>墨库 1.0</b> · 你的私人电子书库</p>' +
      '<p>支持导入 TXT、EPUB、PDF、MOBI、AZW3，也提供公版书城「墨库」。</p>' +
      '<p>书籍与阅读进度保存在当前设备的浏览器数据库（IndexedDB）中，按账号区分；登录同一账号即可看到之前的书。换设备时请使用「导出备份 / 恢复备份」迁移书库。</p>' +
      '<p>书城图书均来自公共领域（Project Gutenberg），可免费阅读。</p>' +
      '</div>'
    );
  }

  /* ---------- 导入 ---------- */
  function bindImport() {
    $('filePicker').addEventListener('change', () => {
      const files = Array.from($('filePicker').files || []);
      $('filePicker').value = '';
      if (files.length) importFiles(files);
    });
    $('backupPicker').addEventListener('change', () => {
      const file = $('backupPicker').files[0];
      $('backupPicker').value = '';
      if (file) importBackup(file);
    });
  }

  function openImportSheet() {
    openSheet(
      '<div class="sheet-title">添加书籍</div>' +
      '<button class="sheet-row" data-act="file"><span class="ico">＋</span><span class="txt"><b>从本机导入</b><i>TXT / EPUB / PDF / MOBI / AZW3</i></span><span class="chev">›</span></button>' +
      '<button class="sheet-row" data-act="url"><span class="ico">↗</span><span class="txt"><b>通过链接导入</b><i>粘贴书籍文件的下载地址</i></span><span class="chev">›</span></button>' +
      '<button class="sheet-row" data-act="store"><span class="ico">书</span><span class="txt"><b>去墨库挑一本</b><i>公版好书免费下载</i></span><span class="chev">›</span></button>',
      body => {
        body.querySelector('[data-act="file"]').addEventListener('click', () => {
          closeSheet();
          $('filePicker').click();
        });
        body.querySelector('[data-act="url"]').addEventListener('click', openUrlImport);
        body.querySelector('[data-act="store"]').addEventListener('click', () => {
          closeSheet();
          switchView('store');
        });
      }
    );
  }

  function openUrlImport() {
    openSheet(
      '<div class="sheet-title">通过链接导入</div>' +
      '<label class="field"><span>书籍文件地址</span><input id="urlInput" type="url" placeholder="https://…/book.epub" autocomplete="off"></label>' +
      '<button class="btn-primary" id="urlGo" type="button">开始导入</button>' +
      '<p class="auth-note">需为可直接下载的书籍文件地址（.txt / .epub / .pdf / .mobi / .azw3）。部分站点有跨域限制，若失败请先下载到本机再导入。</p>',
      body => {
        body.querySelector('#urlGo').addEventListener('click', async () => {
          const url = body.querySelector('#urlInput').value.trim();
          if (!url) { toast('请填写书籍文件地址'); return; }
          const btn = body.querySelector('#urlGo');
          btn.disabled = true;
          btn.textContent = '正在下载…';
          try {
            const res = await fetch(url);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const blob = await res.blob();
            let name = '';
            try {
              name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
            } catch (e) {}
            const ext = (name.split('.').pop() || '').toLowerCase();
            if (!ALLOWED.includes(ext)) {
              if (blob.type.includes('pdf')) name = (name || '链接书籍') + '.pdf';
              else if (blob.type.includes('epub')) name = (name || '链接书籍') + '.epub';
              else if (blob.type.startsWith('text/')) name = (name || '链接书籍') + '.txt';
              else throw new Error('无法识别书籍格式');
            }
            const file = new File([blob], name, { type: blob.type });
            closeSheet();
            await importFiles([file]);
          } catch (e) {
            btn.disabled = false;
            btn.textContent = '开始导入';
            toast('导入失败：' + (e.message || '网络或跨域限制'));
          }
        });
      }
    );
  }

  async function importFiles(files) {
    let ok = 0;
    let skipped = 0;
    for (const file of files) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!ALLOWED.includes(ext)) { skipped++; continue; }
      const title = file.name.replace(/\.[^.]+$/, '') || '未命名';
      const meta = {
        id: uid(),
        accountId: state.user.id,
        title,
        author: '',
        format: ext,
        size: file.size,
        addedAt: Date.now(),
        lastReadAt: 0,
        progress: { percent: 0, location: null, updatedAt: 0 },
        source: 'local'
      };
      try {
        await DB.putBook(meta);
        await DB.putFile(meta.id, file);
        state.books.unshift(meta);
        ok++;
        enrichMeta(meta);
      } catch (e) {
        skipped++;
      }
    }
    await loadBooks();
    renderAll();
    if (state.view !== 'shelf') switchView('shelf');
    if (ok && skipped) toast('已导入 ' + ok + ' 本，' + skipped + ' 个文件未导入');
    else if (ok) toast('已导入 ' + ok + ' 本书');
    else toast('导入失败，请确认文件格式');
  }

  async function enrichMeta(meta) {
    if (meta.format !== 'epub' || !window.ePub) return;
    try {
      const blob = await DB.getFile(meta.id);
      if (!blob) return;
      const b = ePub(await blob.arrayBuffer());
      const md = await b.loaded.metadata;
      if (md && md.title) {
        const cur = await DB.getBook(meta.id);
        if (cur) {
          cur.title = md.title;
          if (md.creator) cur.author = md.creator;
          await DB.putBook(cur);
          const idx = state.books.findIndex(x => x.id === cur.id);
          if (idx >= 0) state.books[idx] = cur;
          renderShelf();
        }
      }
      try { b.destroy(); } catch (e) {}
    } catch (e) {}
  }

  /* ---------- 导出 ---------- */
  function stamp() {
    const d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  function downloadBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  const safeName = s => String(s || '未命名').replace(/[\\/:*?"<>|\n\r]/g, '_').trim().slice(0, 60) || '未命名';

  function openExportSheet() {
    if (!state.books.length) { toast('书架还是空的，先导入几本书吧'); return; }

    const rows = state.books.map(b => {
      const tone = toneFor(b.title + b.id);
      const pct = Math.round((b.progress && b.progress.percent) || 0);
      return '<label class="export-item">' +
        '<span class="dot" style="background:linear-gradient(150deg,' + tone[0] + ',' + tone[1] + ')"></span>' +
        '<span class="txt"><b>' + esc(b.title) + '</b><i>' + (b.format || '').toUpperCase() + ' · ' + fmtSize(b.size) + (pct ? ' · 已读 ' + pct + '%' : '') + '</i></span>' +
        '<input type="checkbox" value="' + b.id + '" checked>' +
        '</label>';
    }).join('');

    const html = '<div class="sheet-title">导出书籍</div>' +
      '<div class="export-toolbar"><span id="expCount"></span><button type="button" id="expAll">清空</button></div>' +
      '<div class="export-list" id="expList">' + rows + '</div>' +
      '<div class="export-actions">' +
        '<button class="btn-primary" id="expBackup" type="button">导出备份（含阅读进度）</button>' +
        '<button class="btn-ghost" id="expRaw" type="button">导出原文件</button>' +
      '</div>' +
      '<p class="auth-note">备份可在「我的 → 恢复备份」中导入；原文件是导入时的原始格式，不含阅读进度。</p>';

    openSheet(html, body => {
      const boxes = () => Array.from(body.querySelectorAll('#expList input'));
      const checkedBooks = () => boxes()
        .filter(x => x.checked)
        .map(x => state.books.find(b => b.id === x.value))
        .filter(Boolean);

      const sync = () => {
        const n = checkedBooks().length;
        body.querySelector('#expCount').textContent = '已选 ' + n + ' / ' + state.books.length + ' 本';
        body.querySelector('#expAll').textContent = n === state.books.length ? '清空' : '全选';
        body.querySelector('#expBackup').disabled = n === 0;
        body.querySelector('#expRaw').disabled = n === 0;
      };

      body.querySelector('#expList').addEventListener('change', sync);
      body.querySelector('#expAll').addEventListener('click', () => {
        const all = boxes().every(x => x.checked);
        boxes().forEach(x => { x.checked = !all; });
        sync();
      });
      body.querySelector('#expBackup').addEventListener('click', () => {
        const books = checkedBooks();
        if (!books.length) return;
        closeSheet();
        exportBackupBooks(books);
      });
      body.querySelector('#expRaw').addEventListener('click', () => {
        const books = checkedBooks();
        if (!books.length) return;
        closeSheet();
        exportRawBooks(books);
      });
      sync();
    });
  }

  async function exportBackupBooks(books) {
    if (!books.length) return;
    toast('正在打包 ' + books.length + ' 本书…');
    try {
      const zip = new JSZip();
      const manifest = {
        app: 'moku',
        version: 1,
        exportedAt: new Date().toISOString(),
        account: { email: state.user.email, name: state.user.name },
        books: []
      };
      for (const book of books) {
        const blob = await DB.getFile(book.id);
        if (!blob) continue;
        const fileName = 'files/' + book.id + '.' + (book.format || 'bin');
        zip.file(fileName, blob);
        manifest.books.push({
          id: book.id, title: book.title, author: book.author, format: book.format,
          size: book.size, addedAt: book.addedAt, lastReadAt: book.lastReadAt,
          progress: book.progress, source: book.source, sourceId: book.sourceId, file: fileName
        });
      }
      zip.file('manifest.json', JSON.stringify(manifest, null, 2));
      const out = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      downloadBlob(out, '墨库备份-' + stamp() + '.zip');
      toast('备份已导出，共 ' + manifest.books.length + ' 本');
    } catch (e) {
      toast('导出失败：' + (e.message || '未知错误'));
    }
  }

  async function exportRawBooks(books) {
    if (!books.length) return;
    try {
      if (books.length === 1) {
        const b = books[0];
        const blob = await DB.getFile(b.id);
        if (!blob) throw new Error('书籍文件缺失');
        downloadBlob(blob, safeName(b.title) + '.' + (b.format || 'bin'));
        toast('已导出《' + b.title + '》原文件');
        return;
      }
      toast('正在打包 ' + books.length + ' 个原文件…');
      const zip = new JSZip();
      const used = new Set();
      let count = 0;
      for (const b of books) {
        const blob = await DB.getFile(b.id);
        if (!blob) continue;
        const ext = b.format || 'bin';
        let name = safeName(b.title) + '.' + ext;
        let i = 2;
        while (used.has(name)) { name = safeName(b.title) + '(' + i + ').' + ext; i++; }
        used.add(name);
        zip.file(name, blob);
        count++;
      }
      if (!count) throw new Error('没有可导出的文件');
      const out = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      downloadBlob(out, '墨库原文件-' + stamp() + '.zip');
      toast('已导出 ' + count + ' 个原文件');
    } catch (e) {
      toast('导出失败：' + (e.message || '未知错误'));
    }
  }

  async function importBackup(file) {
    if (!window.JSZip) { toast('备份组件未加载，请刷新页面'); return; }
    toast('正在恢复备份…');
    try {
      const zip = await JSZip.loadAsync(file);
      const entry = zip.file('manifest.json');
      if (!entry) throw new Error('备份文件不完整');
      const manifest = JSON.parse(await entry.async('string'));
      if (!manifest || !Array.isArray(manifest.books)) throw new Error('备份格式不正确');
      let added = 0, skipped = 0;
      for (const item of manifest.books) {
        const dup = state.books.find(b => b.title === item.title && b.format === item.format);
        const fileEntry = item.file ? zip.file(item.file) : null;
        if (dup || !fileEntry) { skipped++; continue; }
        const blob = await fileEntry.async('blob');
        const meta = {
          id: uid(),
          accountId: state.user.id,
          title: item.title || '未命名',
          author: item.author || '',
          format: item.format,
          size: blob.size,
          addedAt: item.addedAt || Date.now(),
          lastReadAt: item.lastReadAt || 0,
          progress: item.progress || { percent: 0, location: null, updatedAt: 0 },
          source: item.source || 'local',
          sourceId: item.sourceId || null
        };
        await DB.putBook(meta);
        await DB.putFile(meta.id, blob);
        added++;
      }
      await loadBooks();
      renderAll();
      toast('恢复完成：新增 ' + added + ' 本' + (skipped ? '，跳过 ' + skipped + ' 本（已存在）' : ''));
    } catch (e) {
      toast('恢复失败：' + (e.message || '文件无法读取'));
    }
  }

  /* ---------- 其它 ---------- */
  function bindSheet() {
    $('sheetMask').addEventListener('click', e => {
      if (e.target.id === 'sheetMask') closeSheet();
    });
  }

  function renderAll() {
    renderShelf();
    renderStore();
    renderMe();
  }
})();