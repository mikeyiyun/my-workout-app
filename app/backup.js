/* History backup: the file a person downloads to protect their history or move it to another browser.
   No screen code, and storage only through the sessions it is given. Runs in the browser (as window.WorkoutBackup) and in Node (require).
   Checks a backup file before a restore, works out what restoring it would change, and restores it.
   Uses the session rules (session.js) for the device's local date and the band levels. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./session.js'));
  else root.WorkoutBackup = factory(root.SessionRules);
})(typeof self !== 'undefined' ? self : this, function(SessionRules){
  var TYPE = 'workout-history-backup', VERSION = 1;

  /* records: every History record, deletion markers included (storage's exportAll), so a restore elsewhere
     keeps deleted sessions deleted. now: ms. timeZone: the device's, which dates the file name.
     -> { name, text }: the file's name and its JSON. */
  function build(records, now, timeZone){
    var backup = { type: TYPE, backupVersion: VERSION, exportedAt: new Date(now).toISOString(), sessions: records };
    return {
      name: 'workout-history-' + SessionRules.localDate(now, timeZone) + '.json',
      text: JSON.stringify(backup, null, 2)
    };
  }

  /* ---------- Checking a file before restoring ---------- */

  function refused(reason){ return { ok: false, reason: reason }; }
  function isObject(value){ return !!value && typeof value === 'object' && !Array.isArray(value); }

  /* text: the file's contents, untrusted. The whole file is checked; a file is used whole or not at all.
     -> { ok: true, records } with every record in it, or { ok: false, reason }: why it can't be used, as plain text
     (it can quote the file, so show it as text, never as page code). */
  function check(text){
    var backup;
    try{ backup = JSON.parse(text); }
    catch(e){ return refused('This file isn’t a backup file: it couldn’t be read as one. Choose a backup file downloaded from History, named like workout-history-YYYY-MM-DD.json.'); }
    if(!isObject(backup) || backup.type !== TYPE || !Array.isArray(backup.sessions)) return refused('This file isn’t a workout history backup.');
    if(typeof backup.backupVersion === 'number' && backup.backupVersion > VERSION)
      return refused('This backup was made by a newer version of the app. Update the app (reload this page), then try again.');
    if(backup.backupVersion !== VERSION) return refused('This file isn’t a workout history backup.');
    var records = backup.sessions, first = {}, total = records.length;
    for(var i = 0; i < total; i++){
      var where = 'Entry ' + (i + 1) + ' of ' + total, problem = recordProblem(records[i]);
      if(problem) return refused(where + ' isn’t a session this app records: ' + problem + '. Nothing was restored from this file.');
      if(Object.prototype.hasOwnProperty.call(first, records[i].id))
        return refused(where + ' has the same ID as entry ' + first[records[i].id] + '. Nothing was restored from this file.');
      first[records[i].id] = i + 1;
    }
    return { ok: true, records: records };
  }

  /* What makes a record invalid, in a few words that name the field but never quote the file, or null if it is
     a session record (format version 1, as session.js builds and corrects it) or a deletion marker (storage.js).
     Exactly these fields, so nothing else from the file is ever stored. */
  var SESSION_FIELDS = ['formatVersion', 'id', 'planId', 'planTitle', 'startedAt', 'endedAt', 'timeZone', 'localDate',
    'endedBy', 'status', 'trainingMs', 'warmupMs', 'cooldownMs', 'exercises', 'updatedAt', 'deletedAt'];
  var MARKER_FIELDS = ['id', 'updatedAt', 'deletedAt'];
  var EXERCISE_FIELDS = ['exerciseId', 'name', 'target', 'sets'], SET_FIELDS = ['done', 'reps', 'load', 'durationMs'];
  var ENDED_BY = ['finish', 'timeout'], STATUSES = ['completed', 'partial', 'abandoned'];

  function hasExactly(obj, fields){
    var keys = Object.keys(obj);
    return keys.length === fields.length && fields.every(function(f){ return Object.prototype.hasOwnProperty.call(obj, f); });
  }
  function isText(value){ return typeof value === 'string' && value !== ''; }
  /* A time as toISOString writes it, so later and earlier compare as text, the way storage compares them */
  function isTime(value){
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value;
  }
  function isDate(value){ return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && isTime(value + 'T00:00:00.000Z'); }
  function isZeroOrMore(value){ return typeof value === 'number' && isFinite(value) && value >= 0; }
  function isWhole(value){ return typeof value === 'number' && value >= 0 && Math.floor(value) === value && isFinite(value); }

  function recordProblem(record){
    if(!isObject(record)) return 'it isn’t a record';
    if(!isText(record.id)) return 'it has no ID';
    if(record.deletedAt != null) return markerProblem(record);
    if(!hasExactly(record, SESSION_FIELDS)) return 'its fields aren’t those of a session';
    if(record.formatVersion !== 1) return 'its format version isn’t 1';
    if(!isText(record.planId)) return 'its planId isn’t text';
    if(typeof record.planTitle !== 'string') return 'its planTitle isn’t text';
    var times = ['startedAt', 'endedAt', 'updatedAt'];
    for(var t = 0; t < times.length; t++) if(!isTime(record[times[t]])) return 'its ' + times[t] + ' isn’t a time';
    if(!isText(record.timeZone)) return 'its timeZone isn’t text';
    if(!isDate(record.localDate)) return 'its localDate isn’t a date';
    if(ENDED_BY.indexOf(record.endedBy) < 0) return 'its endedBy isn’t finish or timeout';
    if(STATUSES.indexOf(record.status) < 0) return 'its status isn’t completed, partial or abandoned';
    var durations = ['trainingMs', 'warmupMs', 'cooldownMs'];
    for(var d = 0; d < durations.length; d++) if(!isZeroOrMore(record[durations[d]])) return 'its ' + durations[d] + ' isn’t a time of 0 or more';
    if(!Array.isArray(record.exercises)) return 'its exercises aren’t a list';
    var anyDone = false;
    for(var i = 0; i < record.exercises.length; i++){
      var ex = record.exercises[i], which = 'exercise ' + (i + 1);
      if(!isObject(ex) || !hasExactly(ex, EXERCISE_FIELDS)) return which + ' isn’t an exercise';
      if(!isText(ex.exerciseId) || typeof ex.name !== 'string') return which + ' has no exerciseId or name';
      if(!isObject(ex.target) || !hasExactly(ex.target, ['sets', 'reps']) || !isWhole(ex.target.sets) || !isWhole(ex.target.reps))
        return which + ' has a target that isn’t sets and reps';
      if(!Array.isArray(ex.sets)) return which + ' has no list of sets';
      for(var j = 0; j < ex.sets.length; j++){
        var problem = setProblem(ex.sets[j]);
        if(problem) return which + ', set ' + (j + 1) + ' ' + problem;
        if(ex.sets[j].done) anyDone = true;
      }
    }
    if(!anyDone) return 'it has no set done';
    return null;
  }
  function markerProblem(record){
    if(!hasExactly(record, MARKER_FIELDS)) return 'it is marked deleted but holds more than its ID and times';
    if(!isTime(record.deletedAt)) return 'its deletedAt isn’t a time';
    if(!isTime(record.updatedAt)) return 'its updatedAt isn’t a time';
    return null;
  }
  function setProblem(set){
    if(!isObject(set) || !hasExactly(set, SET_FIELDS) || typeof set.done !== 'boolean') return 'isn’t a set';
    if(!set.done) return set.reps === null && set.load === null && set.durationMs === null ? null : 'isn’t done but holds reps, load or a set time';
    if(!isWhole(set.reps)) return 'has reps that aren’t a whole number';
    if(!(set.durationMs === null || isZeroOrMore(set.durationMs))) return 'has a set time that isn’t 0 or more';
    var load = set.load;
    if(load === null) return null;
    if(isObject(load) && load.type === 'weight' && hasExactly(load, ['type', 'lb']) && isZeroOrMore(load.lb)) return null;
    if(isObject(load) && load.type === 'band' && hasExactly(load, ['type', 'level']) && SessionRules.BANDS.indexOf(load.level) >= 0) return null;
    return 'has a load that isn’t a weight in lb or a band level';
  }

  /* ---------- What a restore would change ---------- */

  function isMarker(record){ return record.deletedAt != null; }

  /* imported: the records of a file that passed check. current: every record in History here, deletion markers
     included (storage's exportAll). moves: the plan rules' move list (PlanRules.moves), [] if the plan index didn't load.
     options: { bringBack: true to bring back sessions deleted here that the file holds, now: ms, the time of the restore }.
     Merges by ID: a new ID is added; for a matching ID the later updatedAt wins; an equal one keeps what is here.
     Imported sessions under a plan's former ID are moved to its current ID first; recorded titles are kept.
     -> { counts: { added, updated, deleted, broughtBack, unchanged }, writes: the records to store, in file order,
     canBringBack: how many sessions deleted here the file holds that would stay deleted without bringBack }.
     Counts are of what History shows: a session that wins is updated (or comes back, if it was deleted here),
     a marker that wins over a session here deletes it, and a marker for a session not shown here changes nothing shown,
     though it is still written, so that session stays deleted if a later restore brings it.
     Neither list given is changed. */
  function compare(imported, current, moves, options){
    var here = {}, counts = newCounts(), writes = [], canBringBack = 0;
    current.forEach(function(record){ here[record.id] = record; });
    underCurrentPlanIds(imported, moves).forEach(function(record){
      var mine = Object.prototype.hasOwnProperty.call(here, record.id) ? here[record.id] : null;
      if(deletedHere(mine, record)) canBringBack++;
      var decision = decide(mine, record, options);
      counts[decision.change]++;
      if(decision.write) writes.push(decision.write);
    });
    return { counts: counts, writes: writes, canBringBack: canBringBack };
  }

  function newCounts(){ return { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 0 }; }
  /* The records with sessions under a plan's former ID moved to its current ID, as copies */
  function underCurrentPlanIds(imported, moves){
    var to = {};
    (moves || []).forEach(function(move){ to[move.from] = move.to; });
    return imported.map(function(record){
      if(isMarker(record) || !Object.prototype.hasOwnProperty.call(to, record.planId)) return record;
      var copy = JSON.parse(JSON.stringify(record));
      copy.planId = to[record.planId];
      return copy;
    });
  }
  function wins(mine, record){ return !mine || record.updatedAt > mine.updatedAt; }
  /* A session the file holds that was deleted here after the file's copy last changed: it stays deleted unless brought back */
  function deletedHere(mine, record){ return !!mine && isMarker(mine) && !isMarker(record) && !wins(mine, record); }
  /* The merge rule for one ID. mine: the record here, or null. options: as for compare.
     -> { change: what it changes in what History shows (a key of the counts), write: the record to store, or null }.
     A session brought back is changed at the time of the restore, and always after the marker it replaces,
     so a later restore, of an older backup or one holding that marker, doesn't delete it again. */
  function decide(mine, record, options){
    if(deletedHere(mine, record) && options && options.bringBack){
      var back = JSON.parse(JSON.stringify(record));
      back.updatedAt = new Date(Math.max(options.now, Date.parse(mine.updatedAt) + 1)).toISOString();
      return { change: 'broughtBack', write: back };
    }
    if(!wins(mine, record)) return { change: 'unchanged', write: null };
    if(isMarker(record)) return { change: mine && !isMarker(mine) ? 'deleted' : 'unchanged', write: record };
    return { change: mine ? 'updated' : 'added', write: record };
  }

  /* Restores a checked file into History (sessions: storage's sessions), all of it or none, by the merge rule above.
     The rule is applied to what is stored at the moment of writing, so a change made in another tab since the file
     was compared is never overwritten by an older record. moves, options: as for compare.
     -> Promise of { ok: true, counts } (as compare counts them), or { ok: false, error } with History as it was. */
  function restore(sessions, imported, moves, options){
    var counts = newCounts();
    return sessions.merge(underCurrentPlanIds(imported, moves), function(mine, record){
      var decision = decide(mine, record, options);
      counts[decision.change]++;
      return decision.write;
    }).then(function(result){
      return result.ok ? { ok: true, counts: counts } : result;
    });
  }

  return { build: build, check: check, compare: compare, restore: restore };
});
