export interface Preset {
  id?: number;
  name: string;
  guideName: string;
  backingName: string;
  guide: Blob;
  backing: Blob;
}

const DB_NAME = 'eurydice';
const STORE = 'presets';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open preset storage'));
  });
}

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let result: T;
        let settled = false;
        const fail = (err: unknown) => {
          if (settled) return;
          settled = true;
          db.close();
          reject(err);
        };
        try {
          const tx = db.transaction(STORE, mode);
          const req = run(tx.objectStore(STORE));
          req.onsuccess = () => {
            result = req.result;
          };
          tx.oncomplete = () => {
            if (settled) return;
            settled = true;
            db.close();
            resolve(result);
          };
          tx.onerror = () => fail(tx.error ?? req.error ?? new Error('Preset storage error'));
          tx.onabort = () => fail(tx.error ?? req.error ?? new Error('Preset storage aborted'));
        } catch (err) {
          fail(err);
        }
      }),
  );
}

export function listPresets(): Promise<Preset[]> {
  return withStore<Preset[]>('readonly', (store) => store.getAll());
}

export function addPreset(preset: Omit<Preset, 'id'>): Promise<number> {
  return withStore<IDBValidKey>('readwrite', (store) => store.add(preset)).then((key) => Number(key));
}

export function removePreset(id: number): Promise<void> {
  return withStore<undefined>('readwrite', (store) => store.delete(id)).then(() => undefined);
}
