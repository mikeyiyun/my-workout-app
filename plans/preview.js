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

    return { isOn: storage.previewOn, applyAddress: applyAddress, tap: tap };
  }

  /* Every app page calls this once, after storage.js has loaded and after its History links.
     It applies ?preview=… from the address and shows the links marked data-history-link when the preview is on. */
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
    return preview;
  }

  return { create: create, page: page };
});
