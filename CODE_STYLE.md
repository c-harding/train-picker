# Code style

How to write and change code in this repo. The goal is a codebase that stays small and
readable as trains and features are added: new trains should mostly be data, not new code.

## Structure

- **One concern per module.** Scene, track, stations, camera, UI and recording live apart
  from the trains. Each train type gets its own module under `src/trains/`; anything two or
  more trains use goes in a shared module (under `src/trains/kit/`).
- **Keep functions short.** If a function passes ~150 lines or handles several trains with
  branches, split it: a shared core plus per-train pieces.
- **Names say what a thing is, not where it came from.** A helper used by every train is not
  named after the first train that needed it (`buildNose`, not `buildS423Nose`).

## Trains

- **A train is a description, not a set of flags.** Each train type is one registry entry
  holding its dimensions, formation rule, car builder(s), nose description, platform height,
  livery and the like. Code asks the current train's entry for a value; it does not test
  `if (FLIRT) … else if (LINT) …`.
- **No per-train ternary chains.** A value that differs by train (coupler height, lamp
  position, skirt height, pantograph placement…) is a field in the train's entry with a
  sensible default, read in one place.
- **Abstract as soon as the same code applies to a second train.** Window strips, doors and
  their frames, stripes, skirts, roof sections, buffers, couplers, lettering: write them once,
  parameterised, and reuse them. Copy-and-adjust is the start of the problem, not a shortcut.
- **Prefer rules to lists of numbers.** Derive positions from a few meaningful parameters (a
  door's far edge plus a gap; a run of windows filled by a layout function; the windscreen
  from the nose's flat part) instead of hard-coding measured coordinates that only nearly
  agree. When measurements disagree slightly, pick the rule and accept the small difference.
- **One measuring convention.** Distances along a car are measured from a stated end, and the
  convention is documented once on the train's entry (e.g. "from the nose's tip", "from the
  buffers' faces"), not re-explained at every use.

## State

- **No global mutable state.** State that changes at run time belongs to an object with a clear
  owner (the current train, the scene, the camera), passed in or reached through that owner.
  Module-level constants are fine, including shared resources created once and never changed
  (materials, geometry); keep those out of per-train disposal.
- **Constants are `const`, data is frozen.** Measurement and livery tables never change at run
  time.

## Comments

Code should read without comments; comments say what the code cannot.

- **Write a comment when:**
  - the reason for a choice isn't obvious from the code (a workaround, a trade-off, a
    constraint from rendering such as polygon offsets or shadow acne);
  - a number has a non-obvious meaning or unit, and naming a constant isn't enough;
  - a function's contract needs stating (one short doc comment: what it returns, the
    coordinate frame, units).
- **Don't write a comment that:**
  - restates the code (`// add the box`, `// for each side`);
  - narrates history or how a value was found ("measured off a photo", "as the user asked",
    "was 0.3 before") — that belongs in commit messages, if anywhere;
  - repeats the same explanation at every call site — explain it once where it's defined;
  - describes a value that a well-chosen name already describes.
- **Keep them short.** One line is usual; a doc comment rarely needs more than three. No
  parenthetical asides strung together.
- **Never name external sources** (other games, mods, websites, people) in comments.
- **Update or delete** a comment when the code it describes changes. A stale comment is worse
  than none.

## Changing code

- **Fix the cause, not the symptom.** If a correction needs a special case, first ask whether
  the general code is wrong.
- **Leave it smaller.** When you touch something, remove what it made obsolete: unused
  constants, helpers, branches and comments.
- **No behaviour changes in refactors.** A refactor keeps every train looking the same; check
  with before/after renders.
- **Check before you finish:** `npx tsc --noEmit -p .` passes with no errors (unused locals
  are errors), and the affected trains render correctly.
