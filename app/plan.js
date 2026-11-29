/* Plan rules: what a plan shows and how it runs, from its plan file alone.
   No storage and no screen code. Runs in the browser (as window.PlanRules) and in Node (require).
   Exercise IDs are opaque strings: nothing here reads meaning into them. */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlanRules = factory();
})(typeof self !== 'undefined' ? self : this, function(){

  /* The app's own warm-up and cool-down, shown for a plan that has none of its own */
  var DEFAULT_WARMUP = {
    subtitle: 'Get blood flowing and joints ready before your first set.',
    badge: '5–8 min',
    steps: [
      { name: 'Light cardio', detail: '2–3 min bike, row, jog or skipping' },
      { name: 'Dynamic mobility', detail: 'Leg swings and arm circles, 10 each way' },
      { name: 'Ramp-up set', detail: 'A light set of your first exercise' }
    ]
  };
  var DEFAULT_COOLDOWN = {
    subtitle: 'Bring your heart rate down and restore range of motion.',
    badge: '5 min',
    steps: [
      { name: 'Easy breathing', detail: '1–2 min slow nasal breathing, walk it out' },
      { name: 'Stretch what you trained', detail: '30–45s per side for each muscle you worked' }
    ]
  };

  function copyPhase(phase){
    return { subtitle: phase.subtitle, badge: phase.badge,
      steps: phase.steps.map(function(s){ return { name: s.name, detail: s.detail }; }) };
  }

  /* The plan as the workout page shows it: its own warm-up and cool-down, or the app's where it has none.
     The plan passed in is left unchanged. */
  function forDisplay(plan){
    var shown = {}, key;
    for(key in plan) if(Object.prototype.hasOwnProperty.call(plan, key)) shown[key] = plan[key];
    shown.warmup = copyPhase(plan.warmup || DEFAULT_WARMUP);
    shown.cooldown = copyPhase(plan.cooldown || DEFAULT_COOLDOWN);
    return shown;
  }

  return { forDisplay: forDisplay };
});
