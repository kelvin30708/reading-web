// Reading Web v32: private book data in this browser only (IndexedDB "readingweb-books").
// - "parsed": the extracted book (chapters of text blocks + image Blobs), keyed by the upload id.
//   The original file stays where it always was (store.js files / "readingweb-files"), so nothing
//   already uploaded is lost or re-uploaded: a missing or older parse is rebuilt on open.
// - "audio": cached word audio from the paid voice adapter, keyed "<provider>|<model>|<voice>|<word>".
// Nothing here is ever fetched over the network, so the service worker never sees or caches it.
let dbp;
function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('readingweb-books', 1);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('parsed')) d.createObjectStore('parsed'); if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(name, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(name, mode); const r = fn(t.objectStore(name));
    t.oncomplete = () => res(r && r.result);
    t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const api = name => ({
  get: k => tx(name, 'readonly', s => s.get(k)),
  put: (k, v) => tx(name, 'readwrite', s => s.put(v, k)),
  del: k => tx(name, 'readwrite', s => s.delete(k)),
  clear: () => tx(name, 'readwrite', s => s.clear()),
  count: () => tx(name, 'readonly', s => s.count()),
});
export const parsed = api('parsed');
export const audio = api('audio');
