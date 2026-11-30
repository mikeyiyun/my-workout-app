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

  /* What the matching sessions add up to. Status is the whole session's: abandoned counts as partial, and the work
     done in partial sessions counts. Sets: done sets. Reps: as entered. Volume: weight × reps for sets with a weight,
     not doubled for one-sided exercises; band and unweighted sets are left out, and counted in leftOutOfVolume.
     Training time: the sum of trainingMs. */
  function totals(sessions){
    var t = { sessions: sessions.length, completed: 0, partial: 0, sets: 0, reps: 0, volumeLb: 0,
      leftOutOfVolume: { band: 0, unweighted: 0 }, trainingMs: 0 };
    sessions.forEach(function(s){
      if(s.status === 'completed') t.completed++; else t.partial++;
      t.trainingMs += s.trainingMs;
      s.exercises.forEach(function(ex){
        ex.sets.forEach(function(set){
          if(!set.done) return;
          var reps = typeof set.reps === 'number' ? set.reps : 0; /* older sessions can hold a done set without reps */
          t.sets++;
          t.reps += reps;
          if(set.load && set.load.type === 'weight') t.volumeLb += set.load.lb * reps;
          else if(set.load && set.load.type === 'band') t.leftOutOfVolume.band++;
          else t.leftOutOfVolume.unweighted++;
        });
      });
    });
    return t;
  }

  /* Plan filters apply to whole sessions: several plans mean any of them, and none chosen means every plan */
  function inPlans(session, plans){
    return !plans || !plans.length || plans.indexOf(session.planId) !== -1;
  }

  /* sessions: History's sessions (storage's list, newest first). span: a range() result that is ok.
     filters: { plans: [planId, ...] }, or nothing for no filter.
     -> { sessions, totals }: the sessions in the range and filters, in the order given, and their totals. */
  function report(sessions, span, filters){
    var plans = filters && filters.plans;
    var matching = sessions.filter(function(s){ return inRange(s, span) && inPlans(s, plans); });
    return { sessions: matching, totals: totals(matching) };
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
    return choices.sort(function(a, b){ return a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
  }

  return { range: range, report: report, planChoices: planChoices };
});
