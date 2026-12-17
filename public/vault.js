/*! Chapar durable transfers · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Device-local storage for unfinished transfers. Nothing here is sent to a server:
// it only lets an upload or a download continue after the app is closed and reopened.
// Every record carries its account scope, so one account never sees another's jobs.
(() => {
  'use strict';
  const NAME = 'chapar-vault';
  const VERSION = 1;
  const SOURCE = -1;
  let opening = null;

  const available = () => {
    try {
      return typeof indexedDB !== 'undefined' && !!indexedDB;
    } catch {
      return false;
    }
  };

  function open() {
    if (!available()) return Promise.reject(new Error('IndexedDB unavailable'));
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('jobs')) {
          const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
          jobs.createIndex('scope', 'scope');
        }
        if (!db.objectStoreNames.contains('parts')) db.createObjectStore('parts', { keyPath: ['job', 'index'] });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        db.onclose = () => {
          opening = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        opening = null;
        reject(request.error || new Error('IndexedDB open failed'));
      };
      request.onblocked = () => {
        opening = null;
        reject(new Error('IndexedDB blocked'));
      };
    });
    return opening;
  }

  async function transact(stores, mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      let result;
      let transaction;
      try {
        transaction = db.transaction(stores, mode);
      } catch (error) {
        opening = null;
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB write failed'));
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'));
      try {
        result = work(transaction);
      } catch (error) {
        try {
          transaction.abort();
        } catch {}
        reject(error);
      }
    });
  }

  const request = (operation) =>
    new Promise((resolve, reject) => {
      operation.onsuccess = () => resolve(operation.result);
      operation.onerror = () => reject(operation.error);
    });
  const partRange = (id) => IDBKeyRange.bound([id, -Infinity], [id, Infinity]);

  function clean(record) {
    const copy = { ...record };
    for (const key of Object.keys(copy)) if (typeof copy[key] === 'function') delete copy[key];
    return copy;
  }

  const vault = {
    available,
    /** Saves job metadata. A record never contains a session token. */
    saveJob(record) {
      return transact(['jobs'], 'readwrite', (tx) => {
        tx.objectStore('jobs').put(clean(record));
      });
    },
    /** Saves an upload's source file and its metadata in one transaction. */
    saveSource(record, blob) {
      return transact(['jobs', 'parts'], 'readwrite', (tx) => {
        tx.objectStore('jobs').put(clean(record));
        tx.objectStore('parts').put({ job: record.id, index: SOURCE, data: blob });
      });
    },
    async source(id) {
      let found = null;
      await transact(['parts'], 'readonly', (tx) => {
        const read = tx.objectStore('parts').get([id, SOURCE]);
        read.onsuccess = () => {
          found = read.result?.data || null;
        };
      });
      return found;
    },
    /** Appends one downloaded piece and the new byte count atomically. */
    addPiece(record, index, blob) {
      return transact(['jobs', 'parts'], 'readwrite', (tx) => {
        tx.objectStore('parts').put({ job: record.id, index, data: blob });
        tx.objectStore('jobs').put(clean(record));
      });
    },
    async pieces(id) {
      const rows = [];
      await transact(['parts'], 'readonly', (tx) => {
        const cursor = tx.objectStore('parts').openCursor(partRange(id));
        cursor.onsuccess = () => {
          const position = cursor.result;
          if (!position) return;
          if (position.value.index !== SOURCE) rows.push(position.value);
          position.continue();
        };
      });
      rows.sort((a, b) => a.index - b.index);
      return rows.map((row) => row.data);
    },
    async jobs(scope) {
      let rows = [];
      await transact(['jobs'], 'readonly', (tx) => {
        const store = tx.objectStore('jobs');
        const read = scope ? store.index('scope').getAll(scope) : store.getAll();
        read.onsuccess = () => {
          rows = read.result || [];
        };
      });
      return rows;
    },
    async get(id) {
      let row = null;
      await transact(['jobs'], 'readonly', (tx) => {
        const read = tx.objectStore('jobs').get(id);
        read.onsuccess = () => {
          row = read.result || null;
        };
      });
      return row;
    },
    remove(id) {
      return transact(['jobs', 'parts'], 'readwrite', (tx) => {
        tx.objectStore('jobs').delete(id);
        tx.objectStore('parts').delete(partRange(id));
      });
    },
    /** Removes every job of one account (logout or account removal). */
    async purge(scope) {
      const rows = await vault.jobs(scope);
      for (const row of rows) await vault.remove(row.id);
      return rows.length;
    },
    /** Deletes jobs whose local retention ended. */
    async sweep(now = Date.now()) {
      const rows = await vault.jobs();
      let removed = 0;
      for (const row of rows) {
        if (Number(row.expiresAt) > now) continue;
        await vault.remove(row.id);
        removed++;
      }
      return removed;
    },
    async usage(scope) {
      const rows = await vault.jobs(scope);
      let bytes = 0;
      for (const row of rows) bytes += row.direction === 'up' ? Number(row.size) || 0 : Number(row.done) || 0;
      return { count: rows.length, bytes };
    },
    /** True when the browser reports room for `bytes` more without nearing its quota. */
    async fits(bytes) {
      try {
        const estimate = await navigator.storage?.estimate?.();
        if (!estimate?.quota) return true;
        return (estimate.usage || 0) + bytes < estimate.quota * 0.8;
      } catch {
        return true;
      }
    },
    request(operation) {
      return request(operation);
    },
  };
  window.ChaparVault = vault;
})();
