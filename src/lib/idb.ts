// A small promise wrapper over IndexedDB: one database per name, plain key-value stores. Every failure (private mode,
// quota, a WebView without IndexedDB) resolves to "nothing stored" so callers fall back to the network.

const opened = new Map<string, Promise<IDBDatabase | null>>()

function open(name: string, stores: string[]): Promise<IDBDatabase | null> {
  const key = `${name}:${stores.join(",")}`
  let p = opened.get(key)
  if (!p) {
    p = new Promise((resolve) => {
      try {
        if (typeof indexedDB === "undefined") return resolve(null)
        const req = indexedDB.open(name, 1)
        req.onupgradeneeded = () => {
          for (const s of stores) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s)
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(null)
        req.onblocked = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
    opened.set(key, p)
  }
  return p
}

export interface KvStore<T> {
  get(key: string): Promise<T | undefined>
  put(key: string, value: T): Promise<void>
  del(key: string): Promise<void>
  keys(): Promise<string[]>
}

export function kvStore<T>(dbName: string, store: string, allStores: string[]): KvStore<T> {
  const run = <R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R> | void): Promise<R | undefined> =>
    open(dbName, allStores).then(
      (db) =>
        new Promise<R | undefined>((resolve) => {
          if (!db) return resolve(undefined)
          try {
            const tx = db.transaction(store, mode)
            const req = fn(tx.objectStore(store))
            tx.oncomplete = () => resolve(req ? (req.result as R) : undefined)
            tx.onerror = () => resolve(undefined)
            tx.onabort = () => resolve(undefined)
          } catch {
            resolve(undefined)
          }
        }),
    )
  return {
    get: (key) => run<T>("readonly", (s) => s.get(key) as IDBRequest<T>),
    put: (key, value) => run("readwrite", (s) => void s.put(value, key)).then(() => {}),
    del: (key) => run("readwrite", (s) => void s.delete(key)).then(() => {}),
    keys: () => run<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).then((k) => (k ?? []).map(String)),
  }
}
