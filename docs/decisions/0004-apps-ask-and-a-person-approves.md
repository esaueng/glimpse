# ADR 0004: Apps bring their own list, people agree to it, and a person approves it

- **Status:** Decided by the owner on 26 December 2026. Not deployed when this was written; the state of the
  rollout is in the [roadmap](../ROADMAP.md#one-package-for-apps).
- **Date:** 26 December 2026
- **Changes:** how an app's own data reaches Glimpse, first for OpenLattice3D. Its events stay those of
  [ADR 0001](0001-openlattice3d-v2-parity.md). OpenZCAD and OpenFEA keep their way. Website visits
  ([ADR 0003](0003-totals-only.md)) are not touched.
- **Privacy details:** [Apps that use the package](../PRIVACY.md#apps-that-use-the-package).

## Context

Three CAD apps send totals about people who opted in. Each has its own copy of the same code: the choice, the
sending, the relay on its server, and the list of allowed names, which Glimpse holds once more. One new event touched about 11
files in two repositories. An app could send something that its notice did not mention, and only Glimpse's own list stopped it. A yes had no end, and one tick covered
everything.

## Decision

The owner decided four questions on 26 December 2026.

1. **A person approves every new event and every new value in Glimpse.** Until then nothing about them is stored.
2. **An earlier yes stays valid for six months,** counted from the first time someone opens the new version, and for exactly what
   its notice covered. Then the app asks again.
3. **No ID.** Totals stay the only thing that is kept, so there is nothing that belongs to one person.
4. **The shared code is a package on npm,** `@esaueng/glimpse`, published from this repository.

How this is built:

- **One file in the app, `glimpse.json`,** lists every event with a purpose, a sentence for people, and its values or ranges.
  The browser, the app's server and Glimpse read it with the same code
  ([`packages/glimpse/src/file.ts`](../../packages/glimpse/src/file.ts)).
- **What counts is what three lists have in common:** the person's yes, the app's file, and what is approved in Glimpse. The browser
  applies the first two, the app's server the second, and Glimpse the third, inside the statement that adds to the total. So Stop holds for the very next
  message, also from an older version of the app.
- **Three purposes, each with its own tick:** what people use, what goes wrong, how long things take. None is ticked in advance.
- **Notices have numbers that only go up.** Each event names the notice it was first shown in. A yes to notice 2 covers
  1 and 2. A new event, another sentence, another purpose or finer ranges need a higher number and a new yes.
- **A new value under the same sentence** needs only the approval. Glimpse then asks the person who approves whether the sentence still covers it.
- **Only two answers can widen a yes:** a newly ticked purpose, or "Yes, these too" under the list of what is new. A no to
  something new is not asked again for the same notice, and a full no is not asked again for six months.
- **What was already counted stays approved.** The migration enters the 36 values that OpenLattice3D sends today, so its counts have no
  gap. Anything else waits.

## What this does not do

- **It does not prove a yes.** Glimpse sees a message from the app's server, not the person. Someone who writes their own messages
  can add allowed values. Each app can have 20,000 counts in a UTC day. That keeps a flood out of the totals, but about 30 made-up messages with everything in
  them reach it, and real counts are then lost for the rest of the day. The Apps page says so.
- **It does not judge a sentence.** The code can guarantee that nothing unlisted is stored. Whether "What you
  export" is an honest description stays the decision of the person who approves.
- **It does not take anything back.** A total does not know who added to it. The card says so before the yes.

## Alternatives

- **Approve only new events, not new values.** Fewer clicks. But a value can say more than an event, such as a name of a
  customer's format, and agents write much of the code.
- **Ask everyone again at once.** Cleaner, but it asks people who already agreed for no reason of theirs.
- **An ID with its own tick.** It would show whether people come back. The owner left it out: it needs records again, a way to export and
  to delete them, and it ends the promise of ADR 0003.
- **Keep a list of what was sent in the browser.** The first draft had it, so that people could look later. It was dropped: on a shared computer it shows the
  next person what someone did, and nobody was told about it. The page keeps the list while it is open, as before.
- **A new table for these totals.** Needed once any app can connect. For OpenLattice3D it would split one history over two tables, so the existing
  table stays for now.
- **A yes for each new value too.** The strictest rule. An app with many commands would ask in every release, and people stop reading
  questions that come too often.

## Consequences

- Adding an event is one change in the app, one deployment and one click in Glimpse, and it counts for each person after their next yes.
- A forgotten click delays data. The Apps page shows what waits.
- A sentence that changed without a new question stays on the Apps page as a warning until a person presses "Looks right". Deciding about something else does not remove it.
- Counts are sent together about two seconds after the first. A page that crashes within that time loses them. Before, more than four
  at once were lost, so some totals of OpenLattice3D may rise on the day it moves.
- A message can carry several counts at once, in alphabetical order. Glimpse adds each to its own total and stores no link between them.
- Only apps that are built into Glimpse can connect this way until its pages can show any app's totals. That belongs to the next step of the plan.
