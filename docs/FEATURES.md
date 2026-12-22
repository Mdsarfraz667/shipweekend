# ShipWeekend — features after v1-core

One short spec per feature, written before it is built: what, why, how it is tested.
The outcome (merged commit, tag, or "abandoned") is added when the work ends.

## F-12 Explainable teammate matching (tag `v1.1-matching`)

**What.** The app says, in plain words, why a developer fits a role. No hidden score.

- Browse page (`/ideas`), signed-in viewer with a completed profile: each idea card
  shows a fit line for the viewer's best-fitting open role, e.g. "Good fit for Backend"
  and the reasons below it.
- Idea page (`/ideas/[id]`), same viewer: one fit block per open role, with all reasons.
- Idea page, owner: next to each pending join request, why that requester fits the role
  they asked for.
- Signed-out viewers see nothing extra. A signed-in viewer without a completed profile
  sees one line with a link: "Complete your profile to see how you fit."

**Reasons, always shown as sentences:**

1. Skills: which of the idea's stack tags and which skills implied by the role name the
   developer has, and which are missing. "You know 2 of the 3 stack technologies:
   TypeScript, Node.js. Missing: PostgreSQL." Stack tags are free text and profile
   skills are fixed ids, so both are normalised (lowercase, letters and digits only:
   "Next.js" = "nextjs"). Role names map to skill groups by keyword (frontend, backend,
   mobile, design, data, devops, QA/testing, docs); an unknown role name adds nothing.
2. Experience level: the developer's level next to the owner's. "Advanced, the same
   level as the owner." / "Intermediate; the owner is Expert."
3. Time zone: hours of shared daytime (09:00–22:00 local time) with the owner on the
   idea's Saturday, computed from the two IANA zones for that date so daylight saving is
   right. "9 hours of shared daytime with the owner (Europe/Berlin)."

**Fit label** from fixed, documented rules, not weights: "Strong fit" (at least half of
the stack or a role skill, and 6 or more shared hours), "Good fit" (at least one
matching skill and 3 or more shared hours), otherwise "Partial fit". The label never
hides the reasons, and nothing is ranked or filtered by it: the list order stays
soonest weekend first, so pagination is unchanged.

**Why this one first.** The owner asked for it first. It answers the two questions that
decide whether a team forms: "which idea should I ask to join?" and "which request
should I accept?". It uses only data already on public profiles (skills, level, time
zone), so it needs no schema change and exposes nothing new.

**Rules kept.** Pure function in `src/lib/matching.ts` (no database, no clock); the
queries add the viewer's and owner's public profile fields. No client-side fetching.
Matching never changes who may request or accept: the gate and team rules are untouched.

**How it is tested.**

- Unit: skill normalisation, role keywords, missing skills, level sentence, shared
  hours across zones including a daylight-saving date and zones with no overlap, label
  rules at each boundary.
- Integration (real PostgreSQL): the browse and idea queries return fit only for a
  signed-in viewer with a completed profile; never for a signed-out one; the owner sees
  fit for pending requesters only on their own idea; no private field (email, gate
  numbers) is added to any result.
- Playwright, desktop and phone: fit line on a browse card, fit blocks on the idea
  page, requester fit for the owner, the "complete your profile" line, nothing for a
  signed-out visitor; axe on the changed pages; no overflow at 320px.

**Outcome.** Built as specified: pure matcher `src/lib/matching.ts` with rules in `src/config/matching.ts`,
fit on browse cards, per open role on the idea page and per pending requester for the owner (decision D-020).
