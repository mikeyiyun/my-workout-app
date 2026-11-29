/* History preview switch: turned on or off from the address or by tapping the home page heading.
   Runs in the browser (as window.WorkoutPreview) and in Node (require), like storage.js.
   It hides a feature; it is not a security control. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkoutPreview = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  var TAPS = 7, TAP_GAP_MS = 2000; /* seven taps, each within 2 seconds of the last */

  /* options.storage: a storage component (storage.js).
     options.persist: asks for persistent storage (navigator.storage.persist); null if the browser has none.
     options.rules: the session rules (session.js), for ending timed-out workouts; without them none are ended. */
  function create(options){
    var storage = options.storage, rules = options.rules || null;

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

    /* With the preview on, ends an active session that has timed out (session.js): saves its record, if it has
       a complete set, then clears the workout so the next one starts fresh. active: as stored, or as the workout page
       has it. now: ms. Resolves { ended, message }: ended is false when it hasn't timed out, or when its record could be
       neither saved nor kept on the device (then the workout is left as it is, so nothing is lost).
       A different workout stored since (another ID) is never cleared. */
    var LEFT = 'A workout left for 6 hours without activity ended by itself';
    function endTimedOut(planId, active, now){
      if(!rules || !storage.previewOn() || !rules.timedOut(active, now)) return Promise.resolve({ ended: false, message: '' });
      var record = rules.timedOutRecord(active);
      var saving = record ? storage.sessions.save(record) : Promise.resolve(null);
      return saving.then(function(result){
        if(result && !result.ok && !result.stored && !result.unavailable){
          return { ended: false, message: LEFT + ', but it couldn’t be saved to History or kept on this device, so it has been left as it is.' };
        }
        var current = storage.loadActiveSession(planId);
        if(!(current && current.id && current.id !== active.id)) storage.saveActiveSession(planId, rules.cleared(active, now));
        return { ended: true, message: !result ? LEFT + '. No set was done with its reps and weight or band level, so nothing was saved to History.'
          : result.ok ? LEFT + ', and was saved to History.'
          : result.unavailable ? LEFT + '. History can’t be saved on this device, so it isn’t in History.'
          : LEFT + '. It couldn’t be saved to History yet. It’s stored on this device, and saving will be tried again next time you open the app.' };
      });
    }
    /* Ends every stored active session that has timed out. Resolves { ended: how many, message }. */
    function endTimedOutSessions(now){
      var ended = 0, messages = [];
      return storage.activeSessionPlanIds().reduce(function(done, planId){
        return done.then(function(){
          var active = storage.loadActiveSession(planId);
          if(!active) return;
          return endTimedOut(planId, active, now).then(function(result){
            if(result.ended) ended++;
            if(result.message && messages.indexOf(result.message) < 0) messages.push(result.message);
          });
        });
      }, Promise.resolve()).then(function(){ return { ended: ended, message: messages.join(' ') }; });
    }

    /* For checking the timeout by hand: ?age=7 makes every stored active session look 7 hours older, by moving
       its real times back (start, saves, last action, completions). Only when served from this computer (hostname),
       never on the published site or another device. Returns how many workouts were changed. */
    var LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];
    function ageActiveSessions(search, hostname){
      var match = /[?&]age=(\d+(?:\.\d+)?)(?:[&#]|$)/.exec(search || '');
      if(!match || LOCAL_HOSTS.indexOf(hostname) < 0) return 0;
      var by = Number(match[1]) * 60 * 60 * 1000, changed = 0;
      function back(obj, key){ if(obj && typeof obj[key] === 'number') obj[key] -= by; }
      storage.activeSessionPlanIds().forEach(function(planId){
        var active = storage.loadActiveSession(planId);
        var state = active && active.clock && active.clock.state;
        if(state !== 'running' && state !== 'paused') return;
        ['savedAt', 'lastActionAt', 'startedAt'].forEach(function(key){ back(active, key); });
        (active.phases || []).forEach(function(ph){ back(ph && ph.doneAt, 'at'); });
        (active.steps || []).forEach(function(step){
          ((step && step.rows) || []).forEach(function(r){ back(r && r.doneAt, 'at'); });
        });
        if(storage.saveActiveSession(planId, active).ok) changed++;
      });
      return changed;
    }

    return { isOn: storage.previewOn, applyAddress: applyAddress, tap: tap, saveUnsavedSessions: saveUnsavedSessions,
      endTimedOut: endTimedOut, endTimedOutSessions: endTimedOutSessions, ageActiveSessions: ageActiveSessions };
  }

  /* Every app page calls this once, after storage.js, session.js and plan.js have loaded and after its History links and notes.
     It applies ?preview=… from the address, shows the links marked data-history-link when the preview is on,
     moves data saved under plans' former IDs, ends timed-out workouts, and tries again to save unsaved sessions.
     options.timeouts: false on a workout page, which ends its own timed-out workout (it can upgrade older saves). */
  function page(options){
    var persist = null;
    try{
      if(navigator.storage && navigator.storage.persist) persist = function(){ return navigator.storage.persist(); };
    }catch(e){}
    var storage = WorkoutStorage.browser();
    var preview = create({ storage: storage, persist: persist,
      rules: typeof SessionRules !== 'undefined' ? SessionRules : null });
    preview.applyAddress(location.search);
    /* ?age=… (on this computer only) is applied once: taken out of the address, so reloading doesn't age it again */
    if(preview.ageActiveSessions(location.search, location.hostname)){
      var rest = location.search.replace(/([?&])age=[^&#]*&?/, '$1').replace(/[?&]$/, '');
      history.replaceState(history.state, '', location.pathname + rest + location.hash);
    }
    preview.showLinks = function(){
      var on = preview.isOn();
      Array.prototype.forEach.call(document.querySelectorAll('[data-history-link]'), function(link){ link.hidden = !on; });
    };
    preview.showLinks();
    /* Timed-out workouts are ended when the page opens and whenever it is shown again, and said so in [data-timeout-note].
       timeoutsChecked resolves once the first check is over, so the page shows what's left. */
    function endTimedOut(){
      return preview.endTimedOutSessions(Date.now()).then(function(result){
        if(!result.message) return;
        Array.prototype.forEach.call(document.querySelectorAll('[data-timeout-note]'), function(note){
          note.textContent = result.message;
          note.hidden = false;
        });
      });
    }
    /* Data saved under a plan's former ID is moved to its current ID before anything reads it (storage.js movePlans),
       once the plan index has loaded. planIndex: the index, for pages that use it too; it rejects if it can't load,
       and then nothing is moved until the next open. plansMoved resolves once the move is over, whatever happened. */
    preview.planIndex = fetch('library/plans.json', { cache: 'no-cache' }).then(function(r){
      if(!r.ok) throw new Error('library/plans.json returned ' + r.status);
      return r.json();
    });
    preview.plansMoved = preview.planIndex.then(function(index){
      return storage.movePlans(PlanRules.moves(index)).then(function(result){
        if(!result.ok) console.error('Moving saved data to a plan’s new ID failed; it will be tried again next time', result.error);
      });
    }, function(){ /* no plan index (offline, say): moved on a later open */ }).catch(function(error){
      console.error('Saved data could not be moved to plans’ new IDs', error); /* a page without plan.js, say; scripts/check-pages.js checks */
    });
    var checkTimeouts = !options || options.timeouts !== false;
    preview.timeoutsChecked = preview.plansMoved.then(function(){ return checkTimeouts ? endTimedOut() : null; });
    if(checkTimeouts) document.addEventListener('visibilitychange', function(){ if(document.visibilityState === 'visible') endTimedOut(); });
    /* Sessions left unsaved by a failed save are tried again on every open; problems show in [data-history-problem].
       unsavedRetried resolves once that try is over, so the History list can include what it saved. */
    preview.unsavedRetried = preview.timeoutsChecked.then(preview.saveUnsavedSessions).then(function(result){
      Array.prototype.forEach.call(document.querySelectorAll('[data-history-problem]'), function(note){
        note.textContent = result.message;
        note.hidden = !result.message;
      });
    });
    return preview;
  }

  return { create: create, page: page };
});
