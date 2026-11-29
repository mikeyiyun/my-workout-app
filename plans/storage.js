/* Storage component: the only code that reads or writes browser storage.
   Runs in the browser (as window.WorkoutStorage) and in Node (require), so tests can
   pass in an in-memory stand-in for localStorage. Every name starts with "workout"
   because other sites on the same address share this storage. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkoutStorage = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  function activeSessionKey(planId){ return 'workout:' + planId + ':v1'; }
  var PREVIEW_KEY = 'workout:preview';

  /* options.local: localStorage or a stand-in with getItem, setItem and removeItem; null if unavailable.
     options.sessions: the session store. Tests pass an in-memory one; the browser one comes with history. */
  function create(options){
    var local = options.local;

    /* Active session: synchronous, so it can still be saved as the page closes */
    function saveActiveSession(planId, session){
      try{ local.setItem(activeSessionKey(planId), JSON.stringify(session)); return { ok: true }; }
      catch(e){ return { ok: false, error: e }; }
    }
    function loadActiveSession(planId){
      try{ return JSON.parse(local.getItem(activeSessionKey(planId))); }
      catch(e){ return null; }
    }

    /* History preview switch: off unless turned on */
    function previewOn(){
      try{ return local.getItem(PREVIEW_KEY) === 'history'; }
      catch(e){ return false; }
    }
    function setPreview(on){
      try{
        if(on) local.setItem(PREVIEW_KEY, 'history');
        else local.removeItem(PREVIEW_KEY);
        return { ok: true };
      }
      catch(e){ return { ok: false, error: e }; }
    }

    return { saveActiveSession: saveActiveSession, loadActiveSession: loadActiveSession, previewOn: previewOn, setPreview: setPreview,
      sessions: sessionsApi(options.sessions) };
  }

  /* Sessions in the history: asynchronous. Every operation resolves with ok true or false and never rejects,
     so the app never says something was saved unless it was.
     store: { insert(record) -> Promise<true if added, false if that ID was already there>, getAll() -> Promise<records> },
     or null if there is no session store on this device. */
  function sessionsApi(store){
    function failed(error){ return { ok: false, error: error }; }
    function attempt(work){
      if(!store) return Promise.resolve(failed(new Error('No session store on this device')));
      try{ return Promise.resolve(work()).catch(failed); }
      catch(e){ return Promise.resolve(failed(e)); }
    }
    /* Creates the session only if its ID isn't there yet. Adding it again changes nothing. */
    function add(record){
      return attempt(function(){
        return store.insert(record).then(function(added){ return { ok: true, added: added }; });
      });
    }
    /* Newest first */
    function list(){
      return attempt(function(){
        return store.getAll().then(function(all){
          return { ok: true, sessions: all.slice().sort(function(a, b){ return a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0; }) };
        });
      });
    }
    return { add: add, list: list };
  }

  /* An in-memory session store, for tests. Records are copied in and out, as IndexedDB does. */
  function memorySessions(){
    var records = {};
    function clone(record){ return JSON.parse(JSON.stringify(record)); }
    return {
      insert: function(record){
        if(Object.prototype.hasOwnProperty.call(records, record.id)) return Promise.resolve(false);
        records[record.id] = clone(record);
        return Promise.resolve(true);
      },
      getAll: function(){ return Promise.resolve(Object.keys(records).map(function(id){ return clone(records[id]); })); }
    };
  }

  /* The browser's session store: IndexedDB, keyed by session ID */
  var DB_NAME = 'workout-history', DB_STORE = 'sessions';
  function indexedDBSessions(idb){
    var opening = null;
    function open(){
      if(!opening) opening = new Promise(function(resolve, reject){
        var req = idb.open(DB_NAME, 1);
        req.onupgradeneeded = function(){ req.result.createObjectStore(DB_STORE, { keyPath: 'id' }); };
        req.onsuccess = function(){ resolve(req.result); };
        req.onerror = function(){ reject(req.error); };
        req.onblocked = function(){ reject(new Error('History storage is busy in another tab')); };
      }).catch(function(e){ opening = null; throw e; }); /* try again next time */
      return opening;
    }
    /* Resolves once the transaction has completed, so the record is really stored */
    function run(mode, work){
      return open().then(function(db){
        return new Promise(function(resolve, reject){
          var tx = db.transaction(DB_STORE, mode), result;
          work(tx.objectStore(DB_STORE), function(value){ result = value; });
          tx.oncomplete = function(){ resolve(result); };
          /* An error that isn't handled aborts the transaction; one that is handled doesn't, so only abort fails */
          tx.onabort = function(){ reject(tx.error || new Error('History storage failed')); };
        });
      });
    }
    return {
      insert: function(record){
        return run('readwrite', function(os, done){
          var req = os.add(record); /* add, not put: fails if the ID is already there */
          req.onsuccess = function(){ done(true); };
          req.onerror = function(e){
            if(req.error && req.error.name === 'ConstraintError'){ e.preventDefault(); e.stopPropagation(); done(false); }
          };
        });
      },
      getAll: function(){
        return run('readonly', function(os, done){
          var req = os.getAll();
          req.onsuccess = function(){ done(req.result); };
        });
      }
    };
  }

  /* The page's own storage. Reading window.localStorage or indexedDB can itself throw (blocked site data). */
  function browser(){
    var local = null, idb = null;
    try{ local = window.localStorage; }catch(e){}
    try{ idb = window.indexedDB || null; }catch(e){}
    return create({ local: local, sessions: idb ? indexedDBSessions(idb) : null });
  }

  return { create: create, browser: browser, memorySessions: memorySessions };
});
