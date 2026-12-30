const DB_NAME = "metadata-reader";
const STORE = "files";

export type StoredFile = {
  id: string;
  name: string;
  type: string;
  size: number;
  lastModified: number;
  addedAt: number;
  blob: Blob;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function request<T>(call: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    call.onsuccess = () => resolve(call.result);
    call.onerror = () => reject(call.error);
  });
}

export async function loadStoredFiles(): Promise<StoredFile[]> {
  const db = await openDb();
  const rows = await request(db.transaction(STORE, "readonly").objectStore(STORE).getAll() as IDBRequest<StoredFile[]>);
  db.close();
  return rows.sort((a, b) => a.addedAt - b.addedAt);
}

export async function saveStoredFile(file: StoredFile): Promise<void> {
  const db = await openDb();
  await request(db.transaction(STORE, "readwrite").objectStore(STORE).put(file));
  db.close();
}

export async function deleteStoredFile(id: string): Promise<void> {
  const db = await openDb();
  await request(db.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
  db.close();
}

export async function clearStoredFiles(): Promise<void> {
  const db = await openDb();
  await request(db.transaction(STORE, "readwrite").objectStore(STORE).clear());
  db.close();
}
