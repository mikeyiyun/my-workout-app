# Workout App

Gym workouts built from a shared exercise library, with a record of what each user has done.

## Language

### People

**User**:
A person with an account, whose history is kept with that account.
_Avoid_: Member, customer

**Guest**:
A person using the app without signing in. A guest can follow standard plans and their own custom plans, and their history and custom plans are kept only on their device.
_Avoid_: Anonymous user

### Training

**Library**:
The exercises and standard plans published with the app. Custom plans are never part of it.
_Avoid_: Catalog, content

**Exercise**:
One movement in the library, with its own demonstration and instructions.
_Avoid_: Move

**Custom exercise**:
An exercise someone makes for themselves, with the same attributes as a library exercise, visible only to them and never part of the library. Only their custom plans can use it.
_Avoid_: Personal exercise, user exercise

**Plan**:
A template for one workout: exercises picked from the library with their targets, and its warm-up and cool-down. Standard and custom plans are the same kind of thing and differ only in who can see them. A plan is never changed by the sessions that follow it.
_Avoid_: Workout, program, routine

**Standard plan**:
A plan published with the app and available to everyone.
_Avoid_: Default plan, public plan

**Custom plan**:
A plan someone builds from library exercises and their own custom exercises, from scratch or by copying a standard plan, visible only to them. A copy is independent of the plan it came from. A guest's custom plans are kept only on their device.
_Avoid_: Personal plan, my workout

**Retired plan**:
A standard plan no longer offered to start, still named in the history of everyone who followed it.
_Avoid_: Deleted plan, archived plan

**Session**:
One person's attempt at a plan on one occasion, from starting it until it ends, with what was actually done and when.
_Avoid_: Workout, workout record, log

**Active session**:
A session that has started and not yet ended.
_Avoid_: In-progress workout, current workout

**Discarded session**:
A session that ended without being kept in the history, because it was reset, had no sets done, or history was not being kept.

**History**:
The sessions kept for one person.
_Avoid_: Log, records

**Completed session**:
A session with at least 75% of its sets done, whether the person finished it or it timed out. It counts as completing its plan.

**Partial session**:
A session that does not count as completing its plan, though the work done in it is still part of the history.
_Avoid_: Incomplete workout, failed session

**Abandoned session**:
A partial session that timed out without being finished.
