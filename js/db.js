/* IndexedDB 数据层：账号、书籍元数据、书籍文件分开存放，书架读取时不加载大文件 */
const DB = (() => {
  const NAME = 'moku';
  const VER = 1;
  let dbp = null;

  function open() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const r = indexedDB.open(NAME, VER);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('accounts')) {
            const s = db.createObjectStore('accounts', { keyPath: 'id' });
            s.createIndex('email', 'email', { unique: true });
          }
          if (!db.objectStoreNames.contains('books')) {
            const s = db.createObjectStore('books', { keyPath: 'id' });
            s.createIndex('accountId', 'accountId');
          }
          if (!db.objectStoreNames.contains('files')) {
            db.createObjectStore('files', { keyPath: 'id' });
          }
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return dbp;
  }

  async function store(name, mode = 'readonly') {
    const db = await open();
    return db.transaction(name, mode).objectStore(name);
  }

  const req = r => new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

  return {
    async getAccountByEmail(email) {
      const s = await store('accounts');
      return req(s.index('email').get(email));
    },
    async getAccount(id) {
      const s = await store('accounts');
      return req(s.get(id));
    },
    async putAccount(acc) {
      const s = await store('accounts', 'readwrite');
      return req(s.put(acc));
    },
    async listBooks(accountId) {
      const s = await store('books');
      const list = await req(s.index('accountId').getAll(accountId));
      return list.sort((a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt));
    },
    async getBook(id) {
      const s = await store('books');
      return req(s.get(id));
    },
    async putBook(meta) {
      const s = await store('books', 'readwrite');
      return req(s.put(meta));
    },
    async putFile(id, blob) {
      const s = await store('files', 'readwrite');
      return req(s.put({ id, blob }));
    },
    async getFile(id) {
      const s = await store('files');
      const row = await req(s.get(id));
      return row ? row.blob : null;
    },
    async deleteBook(id) {
      await req((await store('books', 'readwrite')).delete(id));
      await req((await store('files', 'readwrite')).delete(id));
    }
  };
})();