/* Session rules: how an active session becomes a session record in the history.
   No storage and no screen code. Runs in the browser (as window.SessionRules) and in Node (require).
   Functions that need the time take it as an argument, so tests don't depend on the clock. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionRules = factory();
})(typeof self !== 'undefined' ? self : this, function(){

  /* done: sets marked done; total: sets in the workout when it ended (added ones in, removed ones out).
     endedBy: 'finish' or 'timeout'. No sets done: null, meaning no session is kept. */
  function status(done, total, endedBy){
    if(!done) return null;
    if(done * 4 >= total * 3) return 'completed';
    return endedBy === 'timeout' ? 'abandoned' : 'partial';
  }

  /* A random (version 4) UUID. crypto.randomUUID exists only on secure pages, so it isn't used:
     over plain HTTP on a local network only getRandomValues is there. Without either, Math.random. */
  function newId(crypto){
    var bytes = new Uint8Array(16), i;
    if(crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for(i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = '';
    for(i = 0; i < 16; i++){
      hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
      if(i === 3 || i === 5 || i === 7 || i === 9) hex += '-';
    }
    return hex;
  }

  /* The date (YYYY-MM-DD) at a moment, in a time zone such as 'America/New_York' */
  function localDate(at, timeZone){
    var parts = {};
    new Intl.DateTimeFormat('en-US', { timeZone: timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(at)).forEach(function(p){ parts[p.type] = p.value; });
    return parts.year + '-' + parts.month + '-' + parts.day;
  }

  /* What Start Workout keeps in the active session. now: ms; timeZone: the device's. */
  function start(now, timeZone, crypto){
    return { id: newId(crypto), startedAt: now, timeZone: timeZone, localDate: localDate(now, timeZone) };
  }

  var BANDS =['Light', 'Medium', 'Heavy'];

  function entered(value){ return String(value == null ? '' : value).trim(); }
  /* Reps as entered: a whole number, 0 or more, or null if it isn't one (blank included) */
  function wholeReps(value){
    var text = entered(value);
    return /^\d+$/.test(text) ? Number(text) : null;
  }
  /* A weight as entered: a number of lb, 0 or more, or null if it isn't one (blank included) */
  function weightLb(value){
    var text = entered(value);
    return /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : null;
  }

  /* Load for one done set, in the weight-or-band mode in effect when it was marked done */
  function setLoad(step, r){
    if(!step.logsLoad) return null;
    if((r.doneMode || step.mode) === 'band') return BANDS.indexOf(r.band) >= 0 ? { type: 'band', level: r.band } : null;
    var lb = weightLb(r.weight);
    return lb != null ? { type: 'weight', lb: lb } : null;
  }

  /* What Finish needs before a session can be saved: each done set's reps, and its weight or band level
     on an exercise that logs load. Returns [{ step, row, field: 'reps' | 'weight' | 'band' }], empty when nothing is missing. */
  function missingEntries(active){
    var missing = [];
    active.steps.forEach(function(step, i){
      step.rows.forEach(function(r, j){
        if(!r.done) return;
        if(wholeReps(r.reps) == null) missing.push({ step: i, row: j, field: 'reps' });
        if(step.logsLoad && !setLoad(step, r)) missing.push({ step: i, row: j, field: (r.doneMode || step.mode) === 'band' ? 'band' : 'weight' });
      });
    });
    return missing;
  }

  function setRecord(step, r){
    if(!r.done) return { done: false, reps: null, load: null, durationMs: null };
    var reps = parseInt(r.reps, 10);
    return { done: true, reps: reps >= 0 ? reps : 0, load: setLoad(step, r),
      durationMs: typeof r.dur === 'number' ? r.dur : null };
  }

  function ms(n){ return Math.max(0, Number(n) || 0); }

  /* The session record for an active session that has ended, or null if no set was done.
     endedBy: 'finish' or 'timeout'. endedAt: the time it ended, in ms. */
  function buildRecord(active, endedBy, endedAt){
    var done = 0, total = 0;
    var exercises = active.steps.map(function(step){
      var sets = step.rows.map(function(r){
        total++; if(r.done) done++;
        return setRecord(step, r);
      });
      return { exerciseId: step.id, name: step.name, target: { sets: step.target.sets, reps: step.target.reps }, sets: sets };
    });
    var result = status(done, total, endedBy);
    if(!result) return null;
    var phases = active.phases || [];
    var ended = new Date(endedAt).toISOString();
    return {
      formatVersion: 1,
      id: active.id,
      planId: active.planId,
      planTitle: active.planTitle,
      startedAt: new Date(active.startedAt).toISOString(),
      endedAt: ended,
      timeZone: active.timeZone,
      localDate: active.localDate,
      endedBy: endedBy,
      status: result,
      trainingMs: ms(active.clock && active.clock.elapsed),
      warmupMs: ms(phases[0] && phases[0].elapsed),
      cooldownMs: ms(phases[1] && phases[1].elapsed),
      exercises: exercises,
      updatedAt: ended,
      deletedAt: null
    };
  }

  /* The session record to keep for an active session ended by Finish, or null: not ended yet,
     ended while the history preview was off (keepInHistory isn't set), or no set done.
     It depends only on what Finish saved, so it is the same every time it is worked out again. */
  function endedSession(active){
    if(!active || !active.keepInHistory || !active.clock || active.clock.state !== 'finished') return null;
    if(typeof active.endedAt !== 'number' || !active.id) return null;
    return buildRecord(active, 'finish', active.endedAt);
  }

  /* Sets done, and all sets in the session when it ended */
  function setCounts(record){
    var done = 0, total = 0;
    record.exercises.forEach(function(ex){ ex.sets.forEach(function(set){ total++; if(set.done) done++; }); });
    return { done: done, total: total };
  }

  /* A session record's exercise as the library has it, by exercise ID, or null.
     library: library/catalog.json as loaded, or null when it isn't loaded. */
  function inLibrary(exercise, library){
    return (library && library.exercises.filter(function(ex){ return ex.id === exercise.exerciseId; })[0]) || null;
  }

  /* An exercise's name in a session record: from the library, so library corrections show,
     or the name saved with the session when the library isn't loaded or doesn't have it. */
  function exerciseName(exercise, library){
    var found = inLibrary(exercise, library);
    return found ? found.name : exercise.name;
  }

  /* Whether an exercise in a session record logs load (weight or band), from the library.
     null when the library isn't loaded or doesn't have the exercise: it isn't guessed. */
  function logsLoad(exercise, library){
    var found = inLibrary(exercise, library);
    return found ? found.load !== 'none' : null;
  }

  var NO_LIBRARY = 'The exercise library couldn’t be loaded, so this session can’t be corrected now. Try again later.';
  var ENTER_WEIGHT = 'Enter the weight in lb.';

  /* A set time as entered: m:ss, h:mm:ss or whole seconds, more than 0, in ms; or null if it isn't one */
  function setTimeMs(value){
    var text = entered(value), m;
    if(/^\d+$/.test(text)) m = [0, 0, text];
    else if((m = /^(\d+):([0-5]\d)$/.exec(text))) m = [0, m[1], m[2]];
    else if((m = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(text))) m = [m[1], m[2], m[3]];
    else return null;
    var total = ((Number(m[0]) * 60 + Number(m[1])) * 60 + Number(m[2])) * 1000;
    return total > 0 ? total : null;
  }
  var NOT_DONE = { done: false, reps: null, load: null, durationMs: null };

  /* A session record with corrections, as entered on the History page.
     edits: [{ exercise: index, set: index, done: true | false, reps: text, weight: text, band: level, time: text }];
     leave out what isn't edited.
     - A done set: reps and load can change; its set time can't, and it can't switch between weight and band.
     - A set marked not done loses its reps, load and set time.
     - A set newly marked done needs reps, a set time, and a weight or band level if the exercise logs load.
     - If which sets are done changes, status follows the 75% rule again. At least one set must stay done.
     now: ms, the time of the correction. library: library/catalog.json as loaded, or null.
     A session can't be saved with missing data: every done set of an exercise that logs load needs a weight
     or band level afterwards, including sets recorded without one. That needs the library, so without it nothing is corrected.
     Returns { ok: true, changed, record } with a new record (the given one isn't changed),
     or { ok: false, problems: [{ exercise, set, field, message }] }. */
  function correct(record, edits, now, library){
    var unknown = record.exercises.some(function(ex){
      return logsLoad(ex, library) == null && (ex.sets.some(function(set){ return set.done; })
        || edits.some(function(edit){ return edit.done && record.exercises[edit.exercise] === ex; }));
    });
    if(unknown) return { ok: false, problems: [{ exercise: null, set: null, field: 'library', message: NO_LIBRARY }] };
    var out = JSON.parse(JSON.stringify(record)), problems = [], changed = false, doneChanged = false;
    function refuse(edit, field, message){ problems.push({ exercise: edit.exercise, set: edit.set, field: field, message: message }); }
    edits.forEach(function(edit){
      var exercise = out.exercises[edit.exercise], set = exercise && exercise.sets[edit.set];
      if(!set) return refuse(edit, 'set', 'There is no such set.');
      var wasDone = set.done, nowDone = 'done' in edit ? !!edit.done : wasDone;
      if(!nowDone){
        if('reps' in edit || 'weight' in edit || 'band' in edit || 'time' in edit) return refuse(edit, 'set', 'Only done sets can be corrected.');
        if(wasDone){ exercise.sets[edit.set] = copy(NOT_DONE); changed = doneChanged = true; }
        return;
      }
      if(!wasDone){
        set.done = true; changed = doneChanged = true;
        if(!('reps' in edit)){ edit = copy(edit); edit.reps = ''; }
        var ms = setTimeMs(edit.time);
        if(ms == null) refuse(edit, 'time', 'Enter the set time as minutes and seconds, like 1:30.');
        else set.durationMs = ms;
        if('weight' in edit && 'band' in edit) return refuse(edit, 'band', 'Choose a weight or a band level, not both.');
      }else if('time' in edit) refuse(edit, 'time', 'Set times can’t be changed.');
      var isBand = wasDone ? !!set.load && set.load.type === 'band' : 'band' in edit;
      if('reps' in edit){
        var reps = wholeReps(edit.reps);
        if(reps == null) refuse(edit, 'reps', 'Reps must be a whole number, 0 or more.');
        else if(reps !== set.reps){ set.reps = reps; changed = true; }
      }
      if('weight' in edit){
        var lb = weightLb(edit.weight);
        if(isBand) refuse(edit, 'weight', 'A band set can’t be changed to a weight.');
        else if(!logsLoad(exercise, library)) refuse(edit, 'weight', 'This exercise logs no weight.');
        else if(entered(edit.weight) === '') refuse(edit, 'weight', ENTER_WEIGHT);
        else if(lb == null) refuse(edit, 'weight', 'Weight must be a number of lb, 0 or more.');
        else if(!set.load || set.load.lb !== lb){ set.load = { type: 'weight', lb: lb }; changed = true; }
      }
      if('band' in edit){
        if(!isBand) refuse(edit, 'band', 'Only a band set can have a band level.');
        else if(!logsLoad(exercise, library)) refuse(edit, 'band', 'This exercise logs no band level.');
        else if(BANDS.indexOf(edit.band) < 0) refuse(edit, 'band', 'Band level must be Light, Medium or Heavy.');
        else if(!set.load || edit.band !== set.load.level){ set.load = { type: 'band', level: edit.band }; changed = true; }
      }
    });
    out.exercises.forEach(function(ex, i){
      if(!logsLoad(ex, library)) return;
      ex.sets.forEach(function(set, j){
        var reported = problems.some(function(p){ return p.exercise === i && p.set === j && (p.field === 'weight' || p.field === 'band'); });
        if(set.done && !set.load && !reported) refuse({ exercise: i, set: j }, 'weight', ENTER_WEIGHT);
      });
    });
    var counts = setCounts(out);
    if(!counts.done) refuse({ exercise: null, set: null }, 'set', 'At least one set must stay done. To remove the whole session, delete it.');
    if(problems.length) return { ok: false, problems: problems };
    if(doneChanged) out.status = status(counts.done, counts.total, out.endedBy);
    if(changed) out.updatedAt = new Date(now).toISOString();
    return { ok: true, changed: changed, record: changed ? out : record };
  }

  /* A shallow copy, with changes (optional) applied */
  function copy(obj, changes){
    var out = {}, k;
    for(k in obj) if(Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
    for(k in changes || {}) out[k] = changes[k];
    return out;
  }

  /* An active session saved by an older version, with what this version keeps added and nothing taken away.
     The saved object itself isn't changed.
     plan: { id, title, legacySaveOrder, exercises: [{ id, name, sets, reps, logsLoad }] }
     timeZone: the device's. A started session without an ID gets one, with its start estimated
     as the saved time minus the workout clock. Older saves don't record paused time, so the estimate
     can be late, and near midnight its date can be a day late too. The spec gives no better rule. */
  function upgrade(active, plan, timeZone, crypto){
    var out = copy(active);
    if(out.planId == null) out.planId = plan.id;
    if(out.planTitle == null) out.planTitle = plan.title;
    var byId = {};
    plan.exercises.forEach(function(ex){ byId[ex.id] = ex; });
    var legacy = plan.legacySaveOrder || [];
    if(Array.isArray(out.steps)) out.steps = out.steps.map(function(saved, i){
      if(!saved) return saved;
      var step = copy(saved);
      if(step.id == null && out.steps.length === legacy.length) step.id = legacy[i];
      var ex = byId[step.id];
      if(ex){
        if(step.name == null) step.name = ex.name;
        if(step.target == null) step.target = { sets: ex.sets, reps: ex.reps };
        if(step.logsLoad == null) step.logsLoad = ex.logsLoad;
      }
      return step;
    });
    var state = out.clock && out.clock.state;
    /* Saved before workout actions were timed: the time it was saved stands in, once, for the last one */
    if(typeof out.lastActionAt !== 'number' && (state === 'running' || state === 'paused')) out.lastActionAt = Number(out.savedAt) || 0;
    if(!out.id && (state === 'running' || state === 'paused' || state === 'finished')){
      var savedAt = Number(out.savedAt) || 0;
      var began = start(Math.max(0, savedAt - ms(out.clock.elapsed)), timeZone, crypto);
      for(var k in began) out[k] = began[k];
    }
    return out;
  }

  /* ---------- Timeout: with the history preview on, an active session left 6 hours without a workout action ends ---------- */
  var TIMEOUT_MS = 6 * 60 * 60 * 1000;

  /* The last workout action: lastActionAt, or for a save from before it was kept, the time it was saved */
  function lastAction(active){
    return typeof active.lastActionAt === 'number' ? active.lastActionAt : Number(active.savedAt) || 0;
  }

  /* Whether an active session (as stored) has timed out at now (ms): started, not finished,
     and 6 hours or more since its last workout action.
     Only a session that holds what its record needs (its ID, plan, and each exercise's ID, name, target and
     whether it logs load) can time out from stored data; an older one waits for its workout page to upgrade it. */
  function timedOut(active, now){
    var state = active && active.clock && active.clock.state;
    if(state !== 'running' && state !== 'paused') return false;
    if(!selfContained(active)) return false;
    return now - lastAction(active) >= TIMEOUT_MS;
  }
  function selfContained(active){
    return !!active.id && typeof active.startedAt === 'number' && active.planId != null && Array.isArray(active.steps)
      && active.steps.every(function(step){
        return step && step.id != null && step.name != null && step.target && typeof step.logsLoad === 'boolean' && Array.isArray(step.rows);
      });
  }

  /* A done set a timed-out session can keep: it can't ask for what's missing, so a set counts only with its reps,
     and its weight or band level on an exercise that logs load */
  function complete(step, r){
    return !!r.done && wholeReps(r.reps) != null && (!step.logsLoad || !!setLoad(step, r));
  }
  function completion(item){
    var d = item && item.doneAt;
    return d && typeof d.clock === 'number' && typeof d.at === 'number' ? d : null;
  }

  /* The session record for an active session that has timed out, or null if no set is complete.
     Other done sets are saved as not done, and their completion doesn't count.
     trainingMs and endedAt come from the latest completion that still applies (a complete set, or the warm-up or
     cool-down marked done): its workout clock and its real time. Undoing or resetting an item removes its doneAt. */
  function timedOutRecord(active){
    var kept = copy(active), latest = null, anyComplete = false;
    function consider(d){ if(d && (!latest || d.at > latest.at)) latest = d; }
    kept.steps = active.steps.map(function(step){
      var out = copy(step);
      out.rows = step.rows.map(function(r){
        if(!complete(step, r)) return r.done ? copy(r, { done: false }) : r;
        anyComplete = true;
        consider(completion(r));
        return r;
      });
      return out;
    });
    if(!anyComplete) return null;
    (active.phases || []).forEach(function(ph){ if(ph && ph.done) consider(completion(ph)); });
    /* Saved before completions were timed: its saved clock, at most 6 hours, and the time it was saved */
    if(!latest) latest = { clock: Math.min(ms(active.clock && active.clock.elapsed), TIMEOUT_MS), at: lastAction(active) };
    var record = buildRecord(kept, 'timeout', latest.at);
    if(record) record.trainingMs = ms(latest.clock);
    return record;
  }

  /* The active session to keep once a timed-out one has ended: not started, so the next workout starts fresh,
     with what Reset keeps: each exercise's plan settings, its number of sets, and the rest time. now: ms. */
  function cleared(active, now){
    function phase(){ return { elapsed: 0, on: false, done: false, shelved: false }; }
    return {
      savedAt: now,
      planId: active.planId,
      planTitle: active.planTitle,
      clock: { state: 'idle', elapsed: 0, ended: false },
      rest: active.rest,
      phases: [phase(), phase()],
      steps: active.steps.map(function(step){
        var p = step.plan || {};
        return copy(step, { mode: p.mode, rows: step.rows.map(function(){
          return { reps: String(p.reps), weight: p.weight == null ? '' : String(p.weight), band: p.band || 'Medium',
            weightTouched: false, bandTouched: false, repsTouched: false, done: false, doneMode: null, start: null, dur: null };
        }) });
      })
    };
  }

  return { status: status, newId: newId, localDate: localDate, timedOut: timedOut, timedOutRecord: timedOutRecord, cleared: cleared, start: start, buildRecord: buildRecord, endedSession: endedSession, upgrade: upgrade,
    setCounts: setCounts, exerciseName: exerciseName, logsLoad: logsLoad, correct: correct, missingEntries: missingEntries, BANDS: BANDS.slice() };
});
