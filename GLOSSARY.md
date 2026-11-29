# Workout App

Gym workouts built from a shared exercise library, with a record of what each user has done.

## Language

### People

**User**:
A person with an account, whose history is kept with that account.
_Avoid_: Member, customer

**Guest**:
A person using the app without signing in. A guest can follow standard plans, and any history is kept only on their device.
_Avoid_: Anonymous user

### Training

**Exercise**:
One movement in the exercise library, with its own demonstration and instructions.
_Avoid_: Move

**Plan**:
A template that picks exercises from the library for one workout.
_Avoid_: Workout, program, routine

**Standard plan**:
A plan published with the app and available to everyone.
_Avoid_: Default plan, public plan

**Custom plan**:
A plan a user builds from library exercises, visible only to that user.
_Avoid_: Personal plan, my workout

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
