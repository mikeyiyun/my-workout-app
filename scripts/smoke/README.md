# Smoke tests

Drive the real pages in headless Chromium, for what the unit tests in `tests/` can't reach: the page wiring.
Not part of the site, and not run by `scripts/check.sh` or the publish workflow (they need no downloads).

Once per machine, from this folder:

```
npm run setup
```

Then run them after changing a page:

```
npm test
```

`timeout.smoke.js` checks the 6-hour workout timeout: saving and clearing from History, resuming under 6 hours,
a tab left open, which controls count as workout actions, and the preview off. It serves `app/` itself on a free port.

`move.smoke.js` checks that data saved under the Pro Tennis Gym Workout's former ID (`tennis-fullbody`) moves to
`PL-0001`: the old address resumes the unfinished workout, History keeps every session, and a second open changes nothing.

`backup.smoke.js` checks Download on History: the file's name and contents (a session and a deleted session, but
no active session), an empty History, the share sheet where a normal download isn't possible, a cancelled share,
neither download nor share, and the preview off. It also checks a backup file chosen to restore: a file that
can't be used is rejected with its reason shown as text, a valid one shows the counts, and Cancel leaves History as it was.
Restore merges a file into History (added, updated, deleted, moved to the current plan ID) and says what changed;
the same file again changes nothing; and a backup downloaded, then restored after clearing site storage, brings every
session and deletion marker back, while an invalid file changes nothing.
A session deleted here stays deleted unless Bring back deleted sessions is ticked, and then comes back and is listed.

`reports.smoke.js` checks Reports on History: the Sessions / Reports switch, this month by default, this week from
Monday, all time and custom dates (an empty range, and a start after the end), the totals and volume note, a listed
session opening and Back returning to Reports with the same range, a deletion showing in the totals, and the preview off.
The plan filter offers History's plans (a retired one by its saved title), one or several narrow the totals and list, a plan
with no sessions in the range says so, the filters in use are shown with each removable and Clear all, and they stay
through a session's details and back.
The exercise, movement, body part and equipment filters offer what History holds, must all match the same exercise,
and count only its sets, with Time in matching sets and its note when a set has no recorded time; without the library
they say why they aren't available, while the range and plan filter still work.
The trend shows every week or month of the range with empty ones as zero, for the measure chosen, keeps focus on the
choice just changed, follows the filters (Time in matching sets), and stays through a session's details and back.
It checks there is no sideways scroll at phone widths in light and dark; with `SHOTS=<folder>` it also saves screenshots.
