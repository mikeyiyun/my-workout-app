# Exercise library

The one place for exercise videos, posters, instructions and attributes, and
for the standard plans that pick exercises from here by ID. Browse the
exercises in [CATALOG.md](CATALOG.md) or on the site's catalog page.

## Layout

```
library/
  catalog.json, CATALOG.md      generated, do not edit
  plans.json                    generated plan index, do not edit
  exercises/
    EX-0001-barbell-back-squat/
      exercise.md               attributes and instructions
      clip.mp4                  standard demonstration
      poster.jpg                cover image
  plans/
    PL-0001-pro-tennis-gym-workout/
      plan.json                 one standard plan
```

## Naming

- Folder: `<ID>-<name>`, with the name in lowercase words joined by hyphens.
  Spell words out (`romanian-deadlift`, not `rdl`).
- ID: `EX-` and four digits, in running order. It never changes and is never
  reused, even if the exercise is removed. It says nothing about the exercise.
- Plans refer to the ID only, so a folder or exercise can be renamed freely.
- File names are always `exercise.md`, `clip.mp4`, `poster.jpg`. Keep extra
  demonstrations as `clip-2.mp4`, `clip-3.mp4` (the pages do not show them yet).

## Attributes

All are required. Lists go in square brackets. Only `body_secondary` may be empty.

| Attribute | Allowed values |
|---|---|
| `movement` | squat, hinge, lunge, push, pull, rotation, jump |
| `body_primary`, `body_secondary` | legs, glutes, chest, back, shoulders, arms, core |
| `equipment` | barbell, dumbbell, plate, cable, bench, band, bodyweight |
| `side` | unilateral (one side works at a time), bilateral (both together) |
| `load` | weight-or-band (log a weight or band), none |
| `emphasis` | standard, concentric, eccentric, isometric, plyometric |

`source` is where the clip came from. Timing such as a 3-second lowering belongs
in a plan, not here. Make a new exercise only when it needs a different video or
different instructions.

To allow a new value, add it to `scripts/build-catalog.py` and to this table.

## Instructions

`exercise.md` has four headings: `## Form cue` (required, one or two sentences),
`## Instructions`, `## Common mistakes` and `## Safety`. Empty ones are hidden.
Use plain paragraphs and `-` lists; other Markdown shows as typed.

## Add or change an exercise

1. Add or edit the folder under `exercises/`. For a new one, take the next ID.
2. Make the poster from the clip (macOS). This overwrites that poster:
   `swift scripts/make-posters.swift library/exercises/EX-0011-new-name`
3. Rebuild the catalog: `python3 scripts/build-catalog.py`
4. Commit the folder and the generated files together. Publishing stops if the
   catalog is out of date or a check fails.

## Plans

Each standard plan is a folder under `plans/` holding one `plan.json`. Every
plan runs on the app's one shared workout page, at `workout.html?plan=<id>`;
there is no page per plan. `python3 scripts/build-catalog.py` lists each plan
in `plans.json` (the plan index), which the home page, History and catalog
read, so a new plan folder shows up there with no other edits. Each index entry
carries the plan's `url` (the shared page's link) and `file` (where its
`plan.json` is, since a folder name need not match the ID).

The fields of `plan.json`:

- Plan: `id`, `formerIds`, `title`, `summary`, `hero`, `blocks`. Optional:
  `source`, `warmup`, `cooldown`, `legacySaveOrder` (for sessions saved by
  an older version of the page).
- Hero (the top of the plan page): `headline` (two lines; the second is
  emphasised), `intro`. Optional: `kicker` (the small label above),
  `duration` (shown with ⏱), `facts` (more chips after the set count).
- Source (where the workout comes from): `title`, `url`. Optional: `place`,
  `footer` (`[text]` in it becomes a link to `url`), `watchTip` and `safety`
  (replace the app's general "Watch first" and "Train smart" wording).
- Warm-up and cool-down: `subtitle`, `badge` (suggested time), `steps`, each
  with `name` and `detail`. Leave one out and the app's own is shown; one
  that is there must be complete.
- Block: `title`, `subtitle`, `badge`, `exercises`.
- Exercise: `id`, `sets` (1–8), `reps`. Optional: `unit` ("rounds" instead of
  "sets"), `note`, `tempo`, `perSide` (`false` hides the "per side" wording).

### Plan IDs

- ID: `PL-` and four digits, in running order, like exercise IDs. It is
  permanent: every saved workout and History session records it, so changing
  it would split a plan's History. It says nothing about the plan, so the
  title and folder can be renamed freely. The folder is `<ID>-<name>`.
- Never reuse an ID, even for a plan that is retired.
- `formerIds` lists the IDs the plan used to have (`[]` for a new plan). Keep
  them: each device moves what it saved under a former ID to the current one
  the next time it opens the app, and the build check stops a former ID from
  being given to another plan. PL-0001 was `tennis-fullbody`.
- The build check fails on an ID not in `PL-0000` form, two plans with one
  ID, or an ID that is another plan's former ID.

A plan decides order, volume, rest, tempo, its own notes and everything its
page says about it. Names, videos, posters, cues and instructions always come
from the library.

## Preview on this Mac

The pages load JSON files, which browsers block when a file is double-clicked.
From the project root:

```
python3 -m http.server 8000 --directory app
```

Then open <http://localhost:8000/>. `app/library` is a link to `../library`;
keep it, because it is how the site publishes this folder.

### Checking the workout timeout by hand

With the history preview on, a workout left 6 hours without a workout action
ends by itself. To check it without waiting, start a workout, mark a set done
with its reps (and weight), then open any page with `?age=7` added, such as
<http://localhost:8000/history.html?age=7>. Every workout in progress on this
browser (each active session) then looks 7 hours older: History saves it once and the next workout
starts fresh. `age` works only at `localhost` or `127.0.0.1`, never on the
published site or from another device, and it is taken out of the address so
reloading doesn't age the workout again.
