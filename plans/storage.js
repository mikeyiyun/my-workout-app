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
      sessions: options.sessions || null };
  }

  /* The page's own storage. Reading window.localStorage can itself throw (blocked site data). */
  function browser(){
    var local = null;
    try{ local = window.localStorage; }catch(e){}
    return create({ local: local });
  }

  return { create: create, browser: browser };
});
