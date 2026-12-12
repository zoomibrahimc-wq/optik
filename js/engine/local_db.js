/**
 * IndexedDB tabanlı tamamen çevrimdışı yerel veritabanı katmanı.
 * Veritabanı: lgs_optik_offline_v1
 */

export const DB_NAME = 'lgs_optik_offline_v1';
export const DB_VERSION = 1;
export const STORES = [
  'schools',
  'classes',
  'students',
  'templates',
  'exams',
  'exam_results',
];

const STORE_INDEXES = {
  classes: [{ name: 'school_id', keyPath: 'school_id', unique: false }],
  students: [
    { name: 'school_id', keyPath: 'school_id', unique: false },
    { name: 'class_id', keyPath: 'class_id', unique: false },
    { name: 'student_no', keyPath: 'student_no', unique: false },
  ],
  exams: [
    { name: 'template_id', keyPath: 'template_id', unique: false },
    { name: 'school_id', keyPath: 'school_id', unique: false },
  ],
  exam_results: [
    { name: 'exam_id', keyPath: 'exam_id', unique: false },
    { name: 'student_id', keyPath: 'student_id', unique: false },
  ],
};

let dbPromise = null;

// IndexedDB kullanılamayan ortamlarda güvenli bellek içi yedek depo
const memoryStores = new Map();
const memorySeq = new Map();
for (const name of STORES) {
  memoryStores.set(name, new Map());
  memorySeq.set(name, 1);
}

function hasIndexedDB() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function assertStoreName(storeName) {
  if (!STORES.includes(storeName)) {
    throw new Error(`Geçersiz veritabanı mağazası: ${storeName}`);
  }
}

function nowLocalIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

function cloneRecord(rec) {
  if (rec == null) return rec;
  if (typeof structuredClone === 'function') {
    return structuredClone(rec);
  }
  return JSON.parse(JSON.stringify(rec));
}

export function openDb() {
  if (!hasIndexedDB()) {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      for (const storeName of STORES) {
        let store;
        if (!db.objectStoreNames.contains(storeName)) {
          store = db.createObjectStore(storeName, {
            keyPath: 'id',
            autoIncrement: true,
          });
        } else {
          store = event.target.transaction.objectStore(storeName);
        }

        const idxDefs = STORE_INDEXES[storeName] || [];
        for (const idx of idxDefs) {
          if (!store.indexNames.contains(idx.name)) {
            store.createIndex(idx.name, idx.keyPath, { unique: Boolean(idx.unique) });
          }
        }
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('IndexedDB açılamadı.'));
    };
  });

  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB işlem hatası.'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction hatası.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction iptal edildi.'));
  });
}

export async function getAll(storeName) {
  assertStoreName(storeName);
  const db = await openDb();
  if (!db) {
    return Array.from(memoryStores.get(storeName).values()).map(cloneRecord);
  }
  const tx = db.transaction(storeName, 'readonly');
  const store = tx.objectStore(storeName);
  const rows = await reqToPromise(store.getAll());
  return Array.isArray(rows) ? rows : [];
}

export async function getById(storeName, id) {
  assertStoreName(storeName);
  const numId = Number(id);
  if (!Number.isFinite(numId)) return null;
  const db = await openDb();
  if (!db) {
    const found = memoryStores.get(storeName).get(numId);
    return found ? cloneRecord(found) : null;
  }
  const tx = db.transaction(storeName, 'readonly');
  const store = tx.objectStore(storeName);
  const row = await reqToPromise(store.get(numId));
  return row || null;
}

export async function add(storeName, record) {
  assertStoreName(storeName);
  const item = cloneRecord(record || {});
  if (item.id === undefined || item.id === null || item.id === '') {
    delete item.id;
  } else {
    item.id = Number(item.id);
  }
  if (!item.created_at) {
    item.created_at = nowLocalIso();
  }

  const db = await openDb();
  if (!db) {
    const map = memoryStores.get(storeName);
    let assignedId = item.id;
    if (!Number.isFinite(assignedId)) {
      assignedId = memorySeq.get(storeName);
      memorySeq.set(storeName, assignedId + 1);
    } else if (assignedId >= memorySeq.get(storeName)) {
      memorySeq.set(storeName, assignedId + 1);
    }
    item.id = assignedId;
    map.set(assignedId, cloneRecord(item));
    return cloneRecord(item);
  }

  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  const newId = await reqToPromise(store.add(item));
  await txDone(tx);
  item.id = Number(newId);
  return item;
}

export async function put(storeName, record) {
  assertStoreName(storeName);
  const item = cloneRecord(record || {});
  if (item.id !== undefined && item.id !== null && item.id !== '') {
    item.id = Number(item.id);
  } else {
    delete item.id;
  }
  if (!item.created_at) {
    item.created_at = nowLocalIso();
  }

  const db = await openDb();
  if (!db) {
    const map = memoryStores.get(storeName);
    let assignedId = item.id;
    if (!Number.isFinite(assignedId)) {
      assignedId = memorySeq.get(storeName);
      memorySeq.set(storeName, assignedId + 1);
    } else if (assignedId >= memorySeq.get(storeName)) {
      memorySeq.set(storeName, assignedId + 1);
    }
    item.id = assignedId;
    map.set(assignedId, cloneRecord(item));
    return cloneRecord(item);
  }

  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  const savedId = await reqToPromise(store.put(item));
  await txDone(tx);
  item.id = Number(savedId);
  return item;
}

export async function remove(storeName, id) {
  assertStoreName(storeName);
  const numId = Number(id);
  if (!Number.isFinite(numId)) return false;

  const db = await openDb();
  if (!db) {
    return memoryStores.get(storeName).delete(numId);
  }
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  await reqToPromise(store.delete(numId));
  await txDone(tx);
  return true;
}

export async function clearStore(storeName) {
  assertStoreName(storeName);
  const db = await openDb();
  if (!db) {
    memoryStores.get(storeName).clear();
    memorySeq.set(storeName, 1);
    return;
  }
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.objectStore(storeName);
  await reqToPromise(store.clear());
  await txDone(tx);
}

export async function exportAllData() {
  const storesData = {};
  for (const storeName of STORES) {
    storesData[storeName] = await getAll(storeName);
  }
  return {
    app: 'lgs_optik_offline',
    db_name: DB_NAME,
    version: DB_VERSION,
    exported_at: new Date().toISOString(),
    stores: storesData,
  };
}

export async function importAllData(data) {
  let payload = data;
  if (typeof payload === 'string') {
    payload = JSON.parse(payload);
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error('Geçersiz yedek dosyası formatı.');
  }

  const sourceStores =
    payload.stores && typeof payload.stores === 'object' ? payload.stores : payload;

  const hasKnownStore = STORES.some((name) => Array.isArray(sourceStores[name]));
  if (!hasKnownStore) {
    throw new Error('Yedek dosyasında geçerli veri mağazası bulunamadı.');
  }

  const counts = {};
  const db = await openDb();
  if (!db) {
    for (const storeName of STORES) {
      const map = memoryStores.get(storeName);
      map.clear();
      let maxId = 0;
      const items = Array.isArray(sourceStores[storeName]) ? sourceStores[storeName] : [];
      for (const raw of items) {
        const item = cloneRecord(raw);
        if (item.id === undefined || item.id === null) {
          maxId += 1;
          item.id = maxId;
        } else {
          item.id = Number(item.id);
          if (item.id > maxId) maxId = item.id;
        }
        map.set(item.id, item);
      }
      memorySeq.set(storeName, maxId + 1);
      counts[storeName] = items.length;
    }
    return { ok: true, counts };
  }

  const tx = db.transaction(STORES, 'readwrite');
  for (const storeName of STORES) {
    const store = tx.objectStore(storeName);
    store.clear();
    const items = Array.isArray(sourceStores[storeName]) ? sourceStores[storeName] : [];
    for (const raw of items) {
      if (!raw || typeof raw !== 'object') continue;
      const item = cloneRecord(raw);
      if (item.id !== undefined && item.id !== null && item.id !== '') {
        item.id = Number(item.id);
      } else {
        delete item.id;
      }
      store.put(item);
    }
    counts[storeName] = items.length;
  }
  await txDone(tx);
  return { ok: true, counts };
}

export async function resetAllData() {
  const db = await openDb();
  if (!db) {
    for (const storeName of STORES) {
      memoryStores.get(storeName).clear();
      memorySeq.set(storeName, 1);
    }
    return { ok: true };
  }
  const tx = db.transaction(STORES, 'readwrite');
  for (const storeName of STORES) {
    tx.objectStore(storeName).clear();
  }
  await txDone(tx);
  return { ok: true };
}
