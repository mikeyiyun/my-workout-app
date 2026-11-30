/* Report calculation: which History sessions fall in a date range, and their totals.
   No storage and no screen code. Runs in the browser (as window.WorkoutReports) and in Node (require).
   Uses the session rules (session.js) for the device's local date. The current time is passed in. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./session.js'));
  else root.WorkoutReports = factory(root.SessionRules);
})(typeof self !== 'undefined' ? self : this, function(SessionRules){

  /* Dates are YYYY-MM-DD strings, worked on as UTC midnights so no time zone can shift them */
  function toDay(text){ return Date.UTC(+text.slice(0, 4), +text.slice(5, 7) - 1, +text.slice(8, 10)); }
  function toText(ms){ return new Date(ms).toISOString().slice(0, 10); }

  var DAY = 86400000;
  function dates(start, end){ return { ok: true, start: toText(start), end: toText(end) }; }

  /* A real date written YYYY-MM-DD, as a date field gives it */
  function isDate(text){
    return typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && toText(toDay(text)) === text;
  }

  /* choice: { kind: 'week' | 'month' | 'year' | 'all' } or { kind: 'custom', start, end } with YYYY-MM-DD dates.
     now: ms. timeZone: the device's, which says what today is.
     -> { ok: true, start, end }: the first and last dates, both included, or null for all time; or { ok: false, reason }
     for custom dates that can't be used. Weeks start on Monday. */
  function range(choice, now, timeZone){
    if(choice.kind === 'all') return { ok: true, start: null, end: null };
    if(choice.kind === 'custom'){
      if(!isDate(choice.start) || !isDate(choice.end)) return { ok: false, reason: 'Choose a start and end date.' };
      if(choice.start > choice.end) return { ok: false, reason: 'The start date is after the end date.' };
      return { ok: true, start: choice.start, end: choice.end };
    }
    var day = toDay(SessionRules.localDate(now, timeZone)), today = new Date(day);
    var y = today.getUTCFullYear(), m = today.getUTCMonth();
    if(choice.kind === 'week'){
      var monday = day - ((today.getUTCDay() + 6) % 7) * DAY;
      return dates(monday, monday + 6 * DAY);
    }
    if(choice.kind === 'year') return dates(Date.UTC(y, 0, 1), Date.UTC(y, 11, 31));
    return dates(Date.UTC(y, m, 1), Date.UTC(y, m + 1, 0));
  }

  /* A session's date is its localDate: the date at Start where it started, never today's time zone */
  function inRange(session, span){
    return (span.start == null || session.localDate >= span.start) && (span.end == null || session.localDate <= span.end);
  }

  /* The category filters, each with the library attribute it reads. Body part is body_primary only. */
  var CATEGORIES = [{ key: 'movements', attribute: 'movement' }, { key: 'bodyParts', attribute: 'body_primary' },
    { key: 'equipment', attribute: 'equipment' }];
  function chosen(filters, key){ return !!filters && !!filters[key] && filters[key].length > 0; }
  function byExercise(filters){
    return chosen(filters, 'exercises') || CATEGORIES.some(function(c){ return chosen(filters, c.key); });
  }
  function libraryEntry(library, id){
    var list = (library && library.exercises) || [];
    for(var i = 0; i < list.length; i++) if(list[i].id === id) return list[i];
    return null;
  }
  /* A library attribute as a list, as movement is one value and the others several */
  function attributeValues(entry, attribute){ return [].concat(entry[attribute]); }
  /* Several values in one filter mean any of them; none chosen matches everything */
  function anyOf(values, choice){
    return !choice || !choice.length || values.some(function(v){ return choice.indexOf(v) !== -1; });
  }
  /* Every exercise-level filter must match this one exercise. Categories come from the library, so its corrections
     apply to old sessions; an exercise it doesn't have matches no category. */
  function exerciseMatches(ex, filters, library){
    if(!anyOf([ex.exerciseId], filters.exercises)) return false;
    var categories = CATEGORIES.filter(function(c){ return chosen(filters, c.key); });
    if(!categories.length) return true;
    var entry = libraryEntry(library, ex.exerciseId);
    return !!entry && categories.every(function(c){ return anyOf(attributeValues(entry, c.attribute), filters[c.key]); });
  }
  /* The exercises of a session whose work counts: all of them, or with exercise-level filters, the matching ones */
  function countedExercises(session, filters, library){
    if(!byExercise(filters)) return session.exercises;
    return session.exercises.filter(function(ex){ return exerciseMatches(ex, filters, library); });
  }
  function hasDoneSet(exercises){
    return exercises.some(function(ex){ return ex.sets.some(function(set){ return set.done; }); });
  }

  /* What the matching sessions add up to, as section 7 of the spec defines each total. Time is trainingMs, or with an
     exercise-level filter, matchingSetsMs (the counted sets' durations) and setsWithoutTime (those with none). */
  function totals(sessions, filters, library){
    var exerciseLevel = byExercise(filters);
    var t = { sessions: sessions.length, completed: 0, partial: 0, sets: 0, reps: 0, volumeLb: 0,
      leftOutOfVolume: { band: 0, unweighted: 0 } };
    if(exerciseLevel){ t.matchingSetsMs = 0; t.setsWithoutTime = 0; } else t.trainingMs = 0;
    sessions.forEach(function(s){
      if(s.status === 'completed') t.completed++; else t.partial++;
      if(!exerciseLevel) t.trainingMs += s.trainingMs;
      countedExercises(s, filters, library).forEach(function(ex){
        ex.sets.forEach(function(set){
          if(!set.done) return;
          var reps = typeof set.reps === 'number' ? set.reps : 0; /* older sessions can hold a done set without reps */
          t.sets++;
          t.reps += reps;
          if(set.load && set.load.type === 'weight') t.volumeLb += set.load.lb * reps;
          else if(set.load && set.load.type === 'band') t.leftOutOfVolume.band++;
          else t.leftOutOfVolume.unweighted++;
          if(!exerciseLevel) return;
          if(typeof set.durationMs === 'number') t.matchingSetsMs += set.durationMs; else t.setsWithoutTime++;
        });
      });
    });
    return t;
  }

  /* sessions: newest first. span: an ok range(). filters: { plans, exercises, movements, bodyParts, equipment }, lists
     where empty means unused. library: the exercise library, or null. -> { sessions, totals, byExercise }.
     Plans apply to whole sessions; with an exercise-level filter, a session needs a done set from a matching exercise. */
  function report(sessions, span, filters, library){
    var plans = filters && filters.plans, exerciseLevel = byExercise(filters);
    var matching = sessions.filter(function(s){
      return inRange(s, span) && anyOf([s.planId], plans) && (!exerciseLevel || hasDoneSet(countedExercises(s, filters, library)));
    });
    return { sessions: matching, totals: totals(matching, filters, library), byExercise: exerciseLevel };
  }

  /* The first day of the week (from Monday) or month holding a day */
  function periodStart(day, unit){
    var d = new Date(day);
    if(unit === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    return day - ((d.getUTCDay() + 6) % 7) * DAY;
  }
  function nextPeriod(day, unit){
    var d = new Date(day);
    return unit === 'month' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) : day + 7 * DAY;
  }

  /* How the matching sessions' totals change, week by week or month by month, with the same matching rules as report().
     unit: 'week' (from Monday) or 'month'. Arguments as report(), then now (ms) and the device's timeZone.
     -> { periods: [{ start, end, totals }] }: every period in the range, oldest first, empty ones included, the first and
     last cut to the range. All time runs from the first matching session to today, so it has no periods without one. */
  function trend(sessions, span, filters, library, unit, now, timeZone){
    var matching = report(sessions, span, filters, library).sessions, first = span.start, last = span.end;
    if(first == null){
      if(!matching.length) return { periods: [] };
      first = last = SessionRules.localDate(now, timeZone);
      matching.forEach(function(s){ if(s.localDate < first) first = s.localDate; if(s.localDate > last) last = s.localDate; });
    }
    var periods = [], end = toDay(last);
    for(var from = periodStart(toDay(first), unit); from <= end; from = nextPeriod(from, unit)){
      var p = { start: toText(Math.max(from, toDay(first))), end: toText(Math.min(nextPeriod(from, unit) - DAY, end)) };
      p.totals = totals(matching.filter(function(s){ return inRange(s, p); }), filters, library);
      periods.push(p);
    }
    return { periods: periods };
  }

  /* The plans the plan filter offers: each plan in History once, whatever the range, sorted by name.
     sessions: newest first. index: the plan index (library/plans.json), or null if it couldn't load.
     A plan is named by its current title in the index, or, once retired from it, by the title its newest session saved.
     -> [{ id, title }] */
  function planChoices(sessions, index){
    var current = {}, seen = {}, choices = [];
    ((index && index.plans) || []).forEach(function(plan){ current[plan.id] = plan.title; });
    sessions.forEach(function(s){
      if(Object.prototype.hasOwnProperty.call(seen, s.planId)) return;
      seen[s.planId] = true;
      choices.push({ id: s.planId, title: Object.prototype.hasOwnProperty.call(current, s.planId) ? current[s.planId] : s.planTitle });
    });
    return choices.sort(byTitle);
  }

  function byTitle(a, b){ return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }

  /* Each exercise in any session in History, once, newest first (sessions are newest first) */
  function historyExercises(sessions){
    var seen = {}, list = [];
    sessions.forEach(function(s){
      s.exercises.forEach(function(ex){
        if(Object.prototype.hasOwnProperty.call(seen, ex.exerciseId)) return;
        seen[ex.exerciseId] = true;
        list.push(ex);
      });
    });
    return list;
  }

  /* The exercises the exercise filter offers: each exercise in History once, whatever the range, sorted by name.
     Named from the library, so its corrections show, or by the name its newest session saved if the library lacks it.
     -> [{ id, title }] */
  function exerciseChoices(sessions, library){
    return historyExercises(sessions).map(function(ex){
      var entry = libraryEntry(library, ex.exerciseId);
      return { id: ex.exerciseId, title: entry ? entry.name : ex.name };
    }).sort(byTitle);
  }

  /* The values the category filters offer: those in the library's attribute lists, in its order, that at least one
     exercise in History has. -> { movements, bodyParts, equipment } */
  function categoryChoices(sessions, library){
    var entries = historyExercises(sessions).map(function(ex){ return libraryEntry(library, ex.exerciseId); })
      .filter(function(entry){ return entry; });
    var attributes = (library && library.attributes) || {}, offered = {};
    CATEGORIES.forEach(function(c){
      offered[c.key] = (attributes[c.attribute] || []).filter(function(value){
        return entries.some(function(entry){ return attributeValues(entry, c.attribute).indexOf(value) !== -1; });
      });
    });
    return offered;
  }

  return { range: range, report: report, trend: trend, planChoices: planChoices, exerciseChoices: exerciseChoices, categoryChoices: categoryChoices };
});
