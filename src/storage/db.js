// EnerLab Industrial — almacenamiento local persistente en IndexedDB con respaldo en memoria para pruebas (PLAN §8, H4).
// Almacenes: sessions, samples, agg_hour, agg_day, events, alarms. Escritura atómica por sesión.

const DB_NAME = 'enerlab_estudiante_v1';
const DB_VERSION = 1;
const STORES = ['sessions', 'samples', 'agg_hour', 'agg_day', 'events', 'alarms'];

function openIndexedDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions', { keyPath: 'sessionId' });
      }
      if (!db.objectStoreNames.contains('samples')) {
        const st = db.createObjectStore('samples', { keyPath: ['sessionId', 't_s'] });
        st.createIndex('bySession', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains('agg_hour')) {
        const st = db.createObjectStore('agg_hour', { keyPath: ['sessionId', 'key'] });
        st.createIndex('bySession', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains('agg_day')) {
        const st = db.createObjectStore('agg_day', { keyPath: ['sessionId', 'key'] });
        st.createIndex('bySession', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains('events')) {
        const st = db.createObjectStore('events', { keyPath: ['sessionId', 'seq'] });
        st.createIndex('bySession', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains('alarms')) {
        const st = db.createObjectStore('alarms', { keyPath: ['sessionId', 'id'] });
        st.createIndex('bySession', 'sessionId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transacción cancelada'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function checkCounts(session, bundle) {
  for (const key of ['samples','hourly','daily','events','alarms']) {
    if (session.counts?.[key] !== undefined && session.counts[key] !== bundle[key]?.length)
      throw new Error('Histórico incompleto en ' + key);
  }
}

// Una transacción para cabecera y detalle. Si falla una fila, se conserva la versión anterior.
async function replaceSession(db, sid, session, rows) {
  const tx = db.transaction(STORES, 'readwrite');
  const committed = txPromise(tx);
  try {
    const range = IDBKeyRange.bound([sid], [sid, []]);
    for (const name of STORES.slice(1)) {
      const store = tx.objectStore(name);
      store.delete(range);
      for (const row of rows?.[name] ?? []) store.add({ ...row, sessionId:sid });
    }
    const headers = tx.objectStore('sessions');
    if (session) headers.put(session);
    else headers.delete(sid);
  } catch (error) {
    tx.abort();
    await committed.catch(() => {});
    throw error;
  }
  await committed;
}

/** Adaptador IndexedDB para navegador. */
export function createIndexedDBStorage() {
  let dbPromise = null;
  const getDb = () => (dbPromise ??= openIndexedDB());

  return {
    backend: 'indexeddb',
    async saveSessionBundle(session, { samples = [], hourly = [], daily = [], events = [], alarms = [] } = {}) {
      const db = await getDb();
      const sid = session.sessionId;
      checkCounts(session, { samples, hourly, daily, events, alarms });
      await replaceSession(db, sid, session, { samples, agg_hour:hourly, agg_day:daily, events, alarms });
      return { ok: true, sessionId: sid };
    },

    async listSessions() {
      const db = await getDb();
      const tx = db.transaction('sessions', 'readonly');
      const all = await reqPromise(tx.objectStore('sessions').getAll());
      return all.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },

    async loadSessionBundle(sessionId) {
      const db = await getDb();
      const tx = db.transaction(STORES, 'readonly');
      const [session, samples, hourly, daily, events, alarms] = await Promise.all([
        reqPromise(tx.objectStore('sessions').get(sessionId)),
        reqPromise(tx.objectStore('samples').index('bySession').getAll(sessionId)),
        reqPromise(tx.objectStore('agg_hour').index('bySession').getAll(sessionId)),
        reqPromise(tx.objectStore('agg_day').index('bySession').getAll(sessionId)),
        reqPromise(tx.objectStore('events').index('bySession').getAll(sessionId)),
        reqPromise(tx.objectStore('alarms').index('bySession').getAll(sessionId)),
      ]);
      if (!session) return null;
      checkCounts(session, { samples, hourly, daily, events, alarms });
      samples.sort((a, b) => a.t_s - b.t_s);
      hourly.sort((a, b) => a.startEpoch_s - b.startEpoch_s);
      daily.sort((a, b) => a.startEpoch_s - b.startEpoch_s);
      events.sort((a, b) => a.seq - b.seq);
      alarms.sort((a, b) => a.id - b.id);
      return { session, samples, hourly, daily, events, alarms };
    },

    async deleteSession(sessionId) {
      const db = await getDb();
      await replaceSession(db, sessionId);
      return { ok: true };
    },
  };
}

/** Respaldo en memoria con idéntica API (para pruebas en Node.js sin IndexedDB). */
export function createMemoryStorage() {
  const store = new Map();
  return {
    backend: 'memory',
    async saveSessionBundle(session, bundle = {}) {
      checkCounts(session, bundle);
      store.set(session.sessionId, structuredClone({ session, ...bundle }));
      return { ok: true, sessionId: session.sessionId };
    },
    async listSessions() {
      return [...store.values()]
        .map((v) => structuredClone(v.session))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    },
    async loadSessionBundle(sessionId) {
      const v = store.get(sessionId);
      return v ? structuredClone(v) : null;
    },
    async deleteSession(sessionId) {
      store.delete(sessionId);
      return { ok: true };
    },
  };
}

/** Devuelve IndexedDB en navegador o memoria en Node.js. */
export function createStorage() {
  if (typeof indexedDB !== 'undefined') return createIndexedDBStorage();
  return createMemoryStorage();
}
