/* Storage component: the only code that reads or writes browser storage.
   Runs in the browser (as window.WorkoutStorage) and in Node (require), so tests can
   pass in an in-memory stand-in for localStorage. Every name starts with "workout"
   because other sites on the same address share this storage. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkoutStorage = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  function activeSessionKey(planId){ return 'workout:' + planId + ':v1'; }
  /* The plan ID in an active session's key, or null if the key is something else */
  function activeSessionPlanId(key){ var match = /^workout:(.+):v1$/.exec(key || ''); return match ? match[1] : null; }
  var PREVIEW_KEY = 'workout:preview';
  var LAST_DOWNLOAD_KEY = 'workout:last-backup-download';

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

    /* The plan IDs with an active session stored, in no order; none if storage is blocked */
    function activeSessionPlanIds(){
      var ids = [];
      try{
        for(var i = 0; i < local.length; i++){
          var id = activeSessionPlanId(local.key(i));
          if(id != null) ids.push(id);
        }
      }catch(e){ return []; }
      return ids;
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

    /* When a History backup was last downloaded on this device (an ISO time), or null. Not part of the backup. */
    function lastDownload(){
      try{ return local.getItem(LAST_DOWNLOAD_KEY) || null; }
      catch(e){ return null; }
    }
    function setLastDownload(at){
      try{ local.setItem(LAST_DOWNLOAD_KEY, at); return { ok: true }; }
      catch(e){ return { ok: false, error: e }; }
    }

    var drafts = correctionDrafts(local);
    var unsaved = unsavedSessions(local);
    var sessions = sessionsApi(options.sessions, unsaved);
    /* Only movePlans rewrites History sessions freely; pages correct them through sessions.correct */
    var rewriteSessions = sessions.rewrite;
    delete sessions.rewrite;

    /* Moves what this device saved under plans' former IDs to their current IDs (moves: PlanRules.moves, each
       { from, to }): the active session, sessions waiting to be saved, and History sessions. Each piece writes the
       new form before removing the old, so it is safe to interrupt and run again: a second run finds nothing to do.
       Recorded titles are kept. Resolves { ok: true }, or { ok: false, error } with whatever failed left readable. */
    function movePlans(moves){
      var to = {}, errors = [];
      moves.forEach(function(move){ to[move.from] = move.to; });
      function moved(record){
        return record && Object.prototype.hasOwnProperty.call(to, record.planId) ? withPlanId(record, to[record.planId]) : null;
      }
      moves.forEach(function(move){
        var result = moveActiveSession(move.from, move.to);
        if(!result.ok) errors.push(result.error);
      });
      if(!unsaved.rewrite(moved)) errors.push(new Error('Sessions waiting to be saved couldn’t be moved to their plan’s new ID'));
      return rewriteSessions(moved).then(function(result){
        if(!result.ok) errors.push(result.error);
        return errors.length ? { ok: false, error: errors[0] } : { ok: true };
      });
    }
    /* The one under the current ID wins a tie, so a run stopped after writing it only has the former one to remove.
       An older save with no savedAt counts as saved at 0. */
    function savedAt(active){ return Number(active.savedAt) || 0; }
    function moveActiveSession(from, to){
      var old = loadActiveSession(from);
      if(!old) return { ok: true };
      var current = loadActiveSession(to);
      if(!(current && savedAt(current) >= savedAt(old))){
        var saved = saveActiveSession(to, old.planId === from ? withPlanId(old, to) : old);
        if(!saved.ok) return saved;
      }
      try{ local.removeItem(activeSessionKey(from)); return { ok: true }; }
      catch(e){ return { ok: false, error: e }; }
    }
    /* A deleted session's draft goes too, whichever tab it was made in */
    var removeSession = sessions.remove;
    sessions.remove = function(id, now){
      return removeSession(id, now).then(function(result){ if(result.ok) drafts.clear(id); return result; });
    };
    /* So does that of a session a merge deletes. One for a session it changes is dropped when next offered, saying so. */
    var mergeSessions = sessions.merge;
    sessions.merge = function(records, choose){
      var deleted = [];
      return mergeSessions(records, function(stored, record){
        var chosen = choose(stored, record);
        if(chosen && isMarker(chosen) && stored && !isMarker(stored)) deleted.push(record.id);
        return chosen;
      }).then(function(result){ if(result.ok) deleted.forEach(drafts.clear); return result; });
    };
    return { saveActiveSession: saveActiveSession, loadActiveSession: loadActiveSession, activeSessionPlanIds: activeSessionPlanIds, previewOn: previewOn, setPreview: setPreview,
      lastDownload: lastDownload, setLastDownload: setLastDownload, sessions: sessions, correctionDrafts: drafts, movePlans: movePlans };
  }

  /* A copy of a saved record with another plan ID */
  function withPlanId(record, planId){
    var out = JSON.parse(JSON.stringify(record));
    out.planId = planId;
    return out;
  }

  /* An object kept as JSON under one localStorage key. Reading never throws: blocked or damaged storage reads as empty.
     write(all) -> true if stored; an empty object removes the key. */
  function storedMap(local, key){
    return {
      read: function(){
        try{
          var all = JSON.parse(local.getItem(key));
          return all && typeof all === 'object' ? all : {};
        }catch(e){ return {}; }
      },
      write: function(all){
        try{
          if(Object.keys(all).length) local.setItem(key, JSON.stringify(all));
          else local.removeItem(key);
          return true;
        }catch(e){ return false; }
      }
    };
  }

  /* Corrections not yet saved, as entered, keyed by session ID, in localStorage: kept as the person types,
     so closing or reloading the page (which iPhone gives no warning of) loses nothing.
     draft: { sessionId, sessionUpdatedAt: the session's updatedAt when the correction started, savedAt: ms,
       savingAs: the updatedAt the correction will have once saved (set when Save changes is tapped), sets: [...] }.
     A draft is offered for 7 days, and only for the version of the session it was made from. */
  var DRAFT_MS = 7 * 24 * 60 * 60 * 1000;
  function correctionDrafts(local){
    var map = storedMap(local, 'workout:correction-drafts');
    /* Either way, so a clock that was ahead can't keep a draft longer */
    function expired(draft, now){ return !draft || !(Math.abs(now - draft.savedAt) <= DRAFT_MS); }
    function drop(sessionId){
      var all = map.read();
      if(!(sessionId in all)) return true;
      delete all[sessionId];
      return map.write(all);
    }
    return {
      /* Keeps the draft in place of any earlier one for its session, and drops drafts that have expired.
         If it can't be kept (storage full, say), the earlier one goes too, so older entries are never offered. */
      save: function(draft){
        var all = map.read();
        Object.keys(all).forEach(function(id){ if(expired(all[id], draft.savedAt)) delete all[id]; });
        all[draft.sessionId] = draft;
        if(map.write(all)) return { ok: true };
        drop(draft.sessionId);
        return { ok: false, error: new Error('The correction draft couldn’t be kept on this device') };
      },
      /* The draft for this version of the session (updatedAt), or null. One that has expired, was saved
         (its savingAs is now the session's updatedAt), or was made from another version is removed;
         stale: true says it was made from another version, so the person can be told. Removing is best effort:
         a draft that can't be removed is still never offered for another version. */
      load: function(sessionId, updatedAt, now){
        var found = map.read()[sessionId];
        if(!found) return { draft: null, stale: false };
        var saved = found.savingAs === updatedAt, stale = found.sessionUpdatedAt !== updatedAt;
        if(!saved && !stale && !expired(found, now)) return { draft: found, stale: false };
        drop(sessionId);
        return { draft: null, stale: stale && !saved && !expired(found, now) };
      },
      clear: function(sessionId){
        return drop(sessionId) ? { ok: true } : { ok: false, error: new Error('The correction draft couldn’t be removed') };
      }
    };
  }

  /* Ended sessions waiting to be saved to History, keyed by session ID, in localStorage: synchronous,
     so a session is stored even if the page closes while the History save is still going. */
  var UNSAVED_KEY = 'workout:unsaved-sessions';
  function unsavedSessions(local){
    var map = storedMap(local, UNSAVED_KEY);
    return {
      store: function(record){ var all = map.read(); all[record.id] = record; return map.write(all); },
      release: function(id){ var all = map.read(); delete all[id]; map.write(all); },
      all: function(){ var all = map.read(); return Object.keys(all).map(function(id){ return all[id]; }); },
      /* change(record) -> the record to keep in its place, or null to leave it. All are written at once.
         -> true if nothing needed writing or the write worked */
      rewrite: function(change){
        var all = map.read(), changed = false;
        Object.keys(all).forEach(function(id){
          var next = change(all[id]);
          if(next){ all[id] = next; changed = true; }
        });
        return !changed || map.write(all);
      }
    };
  }

  /* A deleted session: only its ID, updatedAt and deletedAt are left */
  function isMarker(record){ return !!record.deletedAt; }

  /* Whether corrected differs from stored only as a correction may: which sets are done, reps, load and set time,
     updatedAt, and status, but status only when which sets are done changes (session.js works it out).
     A set done before and after keeps its set time, and can't switch between weight and band.
     A set not done has no reps, load or set time, and at least one set stays done.
     A deleted session can't be corrected. session.js checks each entry. */
  function onlyCorrected(stored, corrected){
    if(isMarker(stored)) return false;
    function fixed(record){
      var out = JSON.parse(JSON.stringify(record));
      delete out.updatedAt; delete out.status;
      (out.exercises || []).forEach(function(ex){
        (ex.sets || []).forEach(function(set){ delete set.done; delete set.reps; delete set.load; delete set.durationMs; });
      });
      return out;
    }
    if(!same(fixed(stored), fixed(corrected))) return false;
    function loadKind(set){ return set.load && set.load.type === 'band' ? 'band' : 'weight'; }
    var doneChanged = false, anyDone = false;
    var setsOk = (stored.exercises || []).every(function(ex, i){
      return ex.sets.every(function(before, j){
        var after = corrected.exercises[i].sets[j];
        if(!!before.done !== !!after.done) doneChanged = true;
        if(!after.done) return after.reps == null && after.load == null && after.durationMs == null;
        anyDone = true;
        return !before.done || (before.durationMs === after.durationMs && loadKind(before) === loadKind(after));
      });
    });
    return setsOk && anyDone && (doneChanged || stored.status === corrected.status);
  }
  function same(a, b){
    if(a === b) return true;
    if(!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    var keys = Object.keys(a);
    if(keys.length !== Object.keys(b).length) return false;
    return keys.every(function(k){ return Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]); });
  }

  /* Sessions in the history: asynchronous. Every operation resolves with ok true or false and never rejects,
     so the app never says something was saved unless it was.
     store: { insert(record) -> Promise<true if added, false if that ID was already there>,
       update(id, change) -> Promise<true if changed, false if that ID isn't there or change(stored) returned null>;
         change gets a copy of the stored record and returns the record to store in its place (same ID), or null
         to leave it. Reading and writing are one step, so nothing can change the record in between,
       merge(records, choose) -> Promise, resolved once all are stored, rejected with none stored; choose(stored copy
         or null, record) returns what to store under record's ID, or null. Reading and writing are one step, as for update,
       getAll() -> Promise<records> },
     or null if there is no session store on this device.
     unsaved: ended sessions waiting to be saved (unsavedSessions). */
  function sessionsApi(store, unsaved){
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
    /* Deletion markers stay in the store, but get and list never show them */
    function shown(all){ return all.filter(function(s){ return !isMarker(s); }); }
    /* Newest first */
    function list(){
      return attempt(function(){
        return store.getAll().then(function(all){
          return { ok: true, sessions: shown(all).sort(function(a, b){ return a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0; }) };
        });
      });
    }
    /* One session by its ID. session: null if there is none with that ID. */
    function get(id){
      return attempt(function(){
        return store.getAll().then(function(all){
          return { ok: true, session: shown(all).filter(function(s){ return s.id === id; })[0] || null };
        });
      });
    }
    /* Every record in History, deletion markers included, in no order: what a backup holds.
       Sessions waiting to be saved aren't in History yet, so they are left out. */
    function exportAll(){
      return attempt(function(){
        return store.getAll().then(function(all){ return { ok: true, records: all }; });
      });
    }
    /* Saves a corrected session (session.js works out the correction) over the one with its ID.
       Fails if there is no session with that ID, so a correction never adds one. */
    function correct(record){
      return attempt(function(){
        return store.update(record.id, function(stored){ return onlyCorrected(stored, record) ? record : null; }).then(function(replaced){
          return replaced ? { ok: true } : failed(new Error('This session isn’t in History, or the correction changes what can’t be corrected'));
        });
      });
    }
    /* Delete (the spec's word; delete is reserved): replaces the session with a marker holding only its ID,
       updatedAt and deletedAt (now, an ISO time), so adding it again, or restoring an older backup, doesn't bring it back.
       The marker's updatedAt is never older than the session's, even if the clock went back since a correction.
       A session already deleted (in another tab, say) keeps its first marker, and that counts as deleted.
       Fails if there is no session with that ID. */
    function remove(id, now){
      return attempt(function(){
        var marker = { id: id, updatedAt: now, deletedAt: now }, alreadyDeleted = false;
        return store.update(id, function(stored){
          if(isMarker(stored)){ alreadyDeleted = true; return null; }
          if(stored.updatedAt > now) marker.updatedAt = stored.updatedAt;
          return marker;
        }).then(function(replaced){
          return replaced || alreadyDeleted ? { ok: true } : failed(new Error('This session isn’t in History'));
        });
      });
    }
    /* Writes many records at once, all or none (restoring a backup). choose(stored, record) gets a copy of what is
       stored under the record's ID at the moment of writing, or null, and returns what to store under that ID
       (record, say), or null to leave it. */
    function merge(records, choose){
      return attempt(function(){
        return store.merge(records, choose).then(function(){ return { ok: true }; });
      });
    }
    /* For moving to a plan's new ID (storage's movePlans): change(record) -> the record to store in its place,
       or null to leave it. Deletion markers are left alone. With no session store there is nothing to change. */
    function rewrite(change){
      if(!store) return Promise.resolve({ ok: true });
      return attempt(function(){
        return store.getAll().then(function(all){
          return shown(all).filter(function(s){ return change(s); }).reduce(function(done, s){
            return done.then(function(){
              return store.update(s.id, function(stored){ return isMarker(stored) ? null : change(stored); });
            });
          }, Promise.resolve());
        }).then(function(){ return { ok: true }; });
      });
    }
    /* Saves a session that has ended. It is stored on the device first and let go only once it is in History,
       so a failed save loses nothing. stored: whether it is still on the device, waiting to be saved.
       With no session store on the device at all, History can never be saved, so it is not stored: unavailable is true. */
    function save(record){
      if(!store) return add(record).then(function(result){ result.stored = false; result.unavailable = true; return result; });
      var storedNow = unsaved.store(record);
      return add(record).then(function(result){
        if(result.ok) unsaved.release(record.id);
        result.stored = !result.ok && storedNow;
        return result;
      });
    }
    /* Tries again to save every unsaved session, one at a time. waiting: how many are still unsaved. */
    function saveUnsaved(){
      var saved = 0;
      return unsaved.all().reduce(function(done, record){
        return done.then(function(){
          return add(record).then(function(result){
            if(result.ok){ unsaved.release(record.id); saved++; }
          });
        });
      }, Promise.resolve()).then(function(){
        var waiting = unsaved.all().length;
        return { ok: waiting === 0, saved: saved, waiting: waiting };
      });
    }
    /* Whether History can be saved on this device: there is a session store and it opens */
    function available(){
      return attempt(function(){
        return Promise.resolve(store.open && store.open()).then(function(){ return { ok: true }; });
      });
    }
    return { add: add, list: list, get: get, exportAll: exportAll, correct: correct, remove: remove, merge: merge, save: save, saveUnsaved: saveUnsaved,
      available: available, rewrite: rewrite };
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
      update: function(id, change){
        if(!Object.prototype.hasOwnProperty.call(records, id)) return Promise.resolve(false);
        var next = change(clone(records[id]));
        if(!next) return Promise.resolve(false);
        records[id] = clone(next);
        return Promise.resolve(true);
      },
      /* Works on a copy and keeps it only once every record is chosen, so a failure stores none */
      merge: function(list, choose){
        try{
          var next = clone(records);
          list.forEach(function(record){
            var stored = Object.prototype.hasOwnProperty.call(next, record.id) ? clone(next[record.id]) : null;
            var chosen = choose(stored, clone(record));
            if(chosen) next[record.id] = clone(chosen);
          });
          records = next;
          return Promise.resolve();
        }catch(e){ return Promise.reject(e); }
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
      open: open,
      insert: function(record){
        return run('readwrite', function(os, done){
          var req = os.add(record); /* add, not put: fails if the ID is already there */
          req.onsuccess = function(){ done(true); };
          req.onerror = function(e){
            if(req.error && req.error.name === 'ConstraintError'){ e.preventDefault(); e.stopPropagation(); done(false); }
          };
        });
      },
      /* In one transaction, so the session can't be changed or deleted between reading it and saving over it */
      update: function(id, change){
        return run('readwrite', function(os, done){
          var req = os.get(id);
          req.onsuccess = function(){
            var next = req.result && change(req.result);
            if(!next){ done(false); return; }
            os.put(next).onsuccess = function(){ done(true); };
          };
        });
      },
      /* In one transaction: if any write fails (or choose throws), the browser undoes them all */
      merge: function(list, choose){
        return run('readwrite', function(os){
          list.forEach(function(record){
            var req = os.get(record.id);
            req.onsuccess = function(){
              var chosen = choose(req.result === undefined ? null : req.result, record);
              if(chosen) os.put(chosen);
            };
          });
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
