/* History backup: the file a person downloads to protect their history or move it to another browser.
   No storage and no screen code. Runs in the browser (as window.WorkoutBackup) and in Node (require).
   Uses the session rules (session.js) for the device's local date. */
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

  return { build: build };
});
