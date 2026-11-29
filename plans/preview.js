/* History preview switch: turned on or off from the address or by tapping the home page heading.
   Runs in the browser (as window.WorkoutPreview) and in Node (require), like storage.js.
   It hides a feature; it is not a security control. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkoutPreview = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  var TAPS = 7, TAP_GAP_MS = 2000; /* seven taps, each within 2 seconds of the last */

  /* options.storage: a storage component (storage.js).
     options.persist: asks for persistent storage (navigator.storage.persist); null if the browser has none. */
  function create(options){
    var storage = options.storage;

    function set(on){
      var result = storage.setPreview(on);
      if(result.ok && on) askToKeepStorage();
      return { ok: result.ok, on: storage.previewOn() };
    }

    /* Ask the browser not to clear this site's storage on its own. A refusal is normal. */
    function askToKeepStorage(){
      if(!options.persist) return;
      try{
        var asked = options.persist();
        if(asked && asked.catch) asked.catch(function(){});
      }catch(e){}
    }

    /* search: the address's query string, such as "?preview=history" */
    function applyAddress(search){
      var match = /[?&]preview=(history|off)(?:[&#]|$)/.exec(search || '');
      if(!match) return null;
      return set(match[1] === 'history');
    }

    /* Heading taps: the home screen app has no address bar. now: the time of the tap, in ms. */
    var taps = 0, lastTap = null;
    function tap(now){
      taps = lastTap !== null && now - lastTap <= TAP_GAP_MS ? taps + 1 : 1;
      lastTap = now;
      if(taps < TAPS) return null;
      taps = 0; lastTap = null;
      var result = set(!storage.previewOn());
      result.message = !result.ok ? 'The history preview could not be changed on this device'
        : result.on ? 'History preview on' : 'History preview off';
      return result;
    }

    /* Tries again to save sessions left unsaved by a failed save, with the preview on or off,
       and resolves with what the page should say: { problem, message }, message '' when there is nothing to say.
       History storage is checked only with the preview on, so with it off no History database is created. */
    function saveUnsavedSessions(){
      return storage.sessions.saveUnsaved().then(function(result){
        if(!storage.previewOn()) return { problem: false, message: '' };
        return storage.sessions.available().then(function(available){
          if(!available.ok) return { problem: true, message: 'History can’t be saved on this device. Your workouts still work, but sessions won’t be added to History.' };
          if(!result.waiting) return { problem: false, message: '' };
          var one = result.waiting === 1;
          return { problem: true, message: (one ? '1 session' : result.waiting + ' sessions')
            + ' couldn’t be saved to History yet. ' + (one ? 'It’s' : 'They’re')
            + ' stored on this device, and saving will be tried again next time you open the app.' };
        });
      });
    }

    return { isOn: storage.previewOn, applyAddress: applyAddress, tap: tap, saveUnsavedSessions: saveUnsavedSessions };
  }

  /* Every app page calls this once, after storage.js has loaded and after its History links and problem note.
     It applies ?preview=… from the address, shows the links marked data-history-link when the preview is on,
     and tries again to save unsaved sessions. */
  function page(){
    var persist = null;
    try{
      if(navigator.storage && navigator.storage.persist) persist = function(){ return navigator.storage.persist(); };
    }catch(e){}
    var preview = create({ storage: WorkoutStorage.browser(), persist: persist });
    preview.applyAddress(location.search);
    preview.showLinks = function(){
      var on = preview.isOn();
      Array.prototype.forEach.call(document.querySelectorAll('[data-history-link]'), function(link){ link.hidden = !on; });
    };
    preview.showLinks();
    /* Sessions left unsaved by a failed save are tried again on every open; problems show in [data-history-problem].
       unsavedRetried resolves once that try is over, so the History list can include what it saved. */
    preview.unsavedRetried = preview.saveUnsavedSessions().then(function(result){
      Array.prototype.forEach.call(document.querySelectorAll('[data-history-problem]'), function(note){
        note.textContent = result.message;
        note.hidden = !result.message;
      });
    });
    return preview;
  }

  return { create: create, page: page };
});
