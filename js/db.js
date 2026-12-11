// IndexedDB storage. Everything the app knows lives here, on the phone.
//
// Stores (all keyed by `id` except settings, keyed by `key`):
//   floors   - { id, name, level }                    (step 2)
//   rooms    - { id, floorId, ... }                   (step 2)
//   pins     - { id, type: cold|draught|mouse, ... }  (step 4)
//   plans    - { id, ... }                            (step 6)
//   photos   - { id, blob, type }                     photo blobs, referenced by id from pins/plans
//   settings - { key, value }                         small app settings (e.g. lastBackupAt)

// Internal id from the app's first name; renaming it would orphan the data already on the phone.
const DB_NAME = 'matti-vs-the-mice';
const DB_VERSION = 1;

export const DATA_STORES = ['floors', 'rooms', 'pins', 'plans', 'photos', 'settings'];

let dbPromise;

export function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ['floors', 'rooms', 'pins', 'plans', 'photos']) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Database is open in another tab. Close it and try again.'));
    });
  }
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

function result(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll(store) {
  const db = await openDb();
  return result(db.transaction(store).objectStore(store).getAll());
}

export async function get(store, key) {
  const db = await openDb();
  return result(db.transaction(store).objectStore(store).get(key));
}

export async function put(store, value) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return done(tx);
}

export async function remove(store, key) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return done(tx);
}

export async function count(store) {
  const db = await openDb();
  return result(db.transaction(store).objectStore(store).count());
}

export async function getSetting(key, fallback = null) {
  const row = await get('settings', key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  return put('settings', { key, value });
}

// Replace the contents of every store in one transaction: all or nothing.
export async function replaceAll(dataByStore) {
  const db = await openDb();
  const tx = db.transaction(DATA_STORES, 'readwrite');
  for (const name of DATA_STORES) {
    const store = tx.objectStore(name);
    store.clear();
    for (const row of dataByStore[name] || []) store.put(row);
  }
  return done(tx);
}

export function newId() {
  return crypto.randomUUID ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
