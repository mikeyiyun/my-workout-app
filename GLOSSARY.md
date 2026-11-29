# Workout App

Gym workouts built from a shared exercise library, with a record of what each user has done.

## Language

### People

**User**:
A person with an account, whose training is recorded.
_Avoid_: Member, customer

**Guest**:
A person using the app without signing in. A guest can follow standard plans, and no training history is kept for them.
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
One user's attempt at a plan on one occasion, with what was actually done and when.
_Avoid_: Workout, workout record, log

**Completed session**:
A session with at least 75% of its sets done, whether the user finished it or it timed out. It counts as completing its plan.

**Partial session**:
A session that does not count as completing its plan, though the work done in it is still part of the history.
_Avoid_: Incomplete workout, failed session

**Abandoned session**:
A partial session that timed out without the user finishing it.
