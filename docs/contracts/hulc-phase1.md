# HULC phase 1 — data contract (Hub Data ⇄ Hub Backend)

Status: **draft, not applied**. Migrations `479`–`483` are on
`feat/hulc-phase1-data` (draft PR into `feat/departments-services`).
Nothing is applied to prod or preview. Applying is Jack's call.

> **Revision 2 (after Review's BLOCK at `5415d6b2`).** `479`–`482` were
> fixed in place (nothing is applied) and `483` adds `hulc_capture`,
> `hulc_bump_count`, the host-level reads and `hulc_reverse_opt_out`. All
> existing function names and signatures are unchanged. Behaviour that
> changed is listed in §7; what Backend must change is §8.
>
> **PROVISIONAL, PENDING JACK:** D1 (who reverses an opt-out), D2 (what a
> host sees), D3 (core member who is also a host), **D4** (out-of-scope
> match placement and held answers) and **reconnect requests** (a
> consented connect card on an opted-out person does not reopen them).
> Lead's defaults are built and tested; Jack confirms at sign-off. They are marked below.

Types: `src/lib/hulc/db-types.ts` (Hub Data owns it). Backend's
`src/lib/hulc/contract.ts` should import from there rather than restate
the shapes. Plan: `/workspace/hulc-plan/plan.md` §3.3–3.5, Phase 1.

## 1. Who can see what (RLS)

Every `hulc_*` table has RLS on, **no anon privileges**, and
**authenticated = SELECT only**. Every policy has the form

```
(SELECT public.is_active_hub_user())
AND ((SELECT public.is_admin()) OR <hulc helper>)
```

`is_admin()` = unscoped `admin` or `super_admin` in `user_roles`
(FFSA admins pass, per Jack's decision D1). **Department membership,
Leadership Team and scoped admin roles do not pass.** Deactivated users
(`users.is_active = false`) hold no role and see nothing: every role and
night helper is false for them, and they cannot be made an owner.

### Roles and area scope (`hulc_roles`)

| role | allowed scope | notes |
|---|---|---|
| `national_admin` | national | covers everything |
| `captain` | region or campus | region covers all campuses in it. **No cap.** |
| `core_team` | campus | **cap of 5 active people** (see §4) |
| `host` | campus | give `expires_at` (plan: 7 days after the night) |
| `follow_up_helper` | campus | stage 2; can own people |
| `member` | campus | stage 2; **no reads in phase 1** except their own role row (`hulc_caller_has_role(NULL)` is false for a member) |

A row is **live** while `revoked_at IS NULL` and (`expires_at IS NULL` or
in the future). Inheritance: national ⊃ region ⊃ campus. One unrevoked
live row per (user, role, area) — `23505` on a duplicate grant. Granting
again after a grant **expired without being revoked** works: a trigger
stamps `revoked_at = now()` on the expired row (audit kept) before the
insert.
**Grants and revokes are service-role writes** (Backend checks the
caller is a national admin / captain in scope / FFSA admin first).

### Newcomer access levels (`hulc_person_access(person_id)`)

| level | who | person row | phone / email / guardian | captures + responses | prayer need | timeline, contact log |
|---|---|---|---|---|---|---|
| `full` | FFSA admin; national admin or captain covering the person; the **owner** while they hold a live core_team / follow_up_helper role covering the person | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inbox` | core team covering the campus, person **unowned**, unmerged, not opted out, `inbox_scope = 'campus'` (Jack: captains **and** core team see the campus inbox) | ✓ | ✗ | ✓ | ✗ | ✗ |
| `host` | live **host grant** (a `host` role row, not any role) on a night where the person was captured | **✗ (function only, see below)** | ✗ | ✗ | ✗ | ✗ |
| `null` | everyone else | ✗ | ✗ | ✗ | ✗ | ✗ |

- **Under-18s** (`is_minor`): only `full` via captain / national admin /
  FFSA admin. Core team (even as owner) and hosts get `null`.
- Opted-out people leave the campus inbox (core team stop seeing them);
  captains still see them (the "do not contact" record).
- **Host level (D2/D3, provisional).** A host reads **no table rows**
  (people, contacts, captures, responses, prayer, timeline). They get
  `hulc_host_night_people(night)` (§4): first name, campus, night, stage,
  how added, when. Not: last name, `next_step`, `contact_id`, school,
  residence, home church, phone, responses, owner. A core team member who is
  also a host of the night gets exactly this for *other core members'*
  people from that night (and still the normal `inbox` / `full` level for
  anyone their core role covers). Under-18s, opted-out and merged people are
  not listed.
- **Core inbox sees `next_step`** (it is on the person row) but never
  `hulc_person_private` (prayer needs) or phone / email / guardian.
- Core team do **not** see people owned by other core team members.
- Region-inbox people (`inbox_scope = 'region'`, no campus) are seen by
  region captains and national admins only.

### Other tables

| table | readable by |
|---|---|
| `hulc_regions`, `hulc_campuses`, `hulc_night_types`, `hulc_consent_texts` | FFSA admin or any live HULC role **except `member`** |
| `hulc_roles` | own rows; national admin / captain whose area covers the row; core team: campus-scoped rows at their campus; FFSA admin |
| `hulc_nights`, `hulc_night_hosts`, `hulc_night_counts`, `hulc_night_gaps` | `hulc_can_see_night`: FFSA admin; national admin / captain / core team covering the campus; live **host grant** on that night (a member listed as host does not count) |
| `hulc_access_log` | FFSA admin, national admin. **Append-only**, also for the service role (no UPDATE / DELETE / TRUNCATE grant, plus a trigger for the table owner). `hulc_timeline` likewise. |
| `hulc_connect_links` | **service role only** (QR token is a credential) |

## 2. Tables

All ids `uuid` (`gen_random_uuid()`), timestamps `timestamptz`. Text
names are trimmed with the explicit whitespace set (NBSP / zero-width
count as whitespace) and 1–80 chars. Full column list and nullability:
`db-types.ts`.

**479 structure**
- `hulc_regions` (slug, name, sort_order, is_active)
- `hulc_campuses` (region_id, slug, name, kind `university|community|high_school`, status `scouting|catalysts_found|planted|established|paused`, city, colour `#RRGGBB`, logo_url `https://…`, first_owner_hours 24, first_message_hours 48, stuck_days 7)
- `hulc_roles` (user_id, role, scope_type, region_id | campus_id, granted_by/at, expires_at, revoked_at/by, note)

**480 nights**
- `hulc_night_types` — seeded `jesus_night`, `living_room_night`, `other`
- `hulc_nights` (campus_id, night_type_id, title, location, starts_at, status `scheduled|open|ended|closed`, ended_at, closed_at/by, event_id → events)
- `hulc_night_hosts` (night_id, user_id) PK both
- `hulc_night_counts` (night_id, kind `in_room|gave_life|recommitted|healed|need_prayer`, value ≥ 0) PK (night_id, kind)
- `hulc_night_gaps` (night_id, kind `gave_life|recommitted|healed|need_prayer`, reason `left_before_details|declined_number|counted_by_mistake`, quantity, note, explained_by)
- `hulc_connect_links` (token `[A-Za-z0-9_-]{32,64}` unique, campus_id, night_id NULL = permanent campus QR, revoked_at). One live link per campus and per night.

**481 people**
- `hulc_consent_texts` (version, locale `en|af`, body, is_active — one active per locale). **No rows yet** (wording pending POPIA sign-off).
- `hulc_people` — name, campus_id / region_id / inbox_scope, is_minor, school_name, year_of_study, residence, home_church, new_place, stage, side_state, owner_user_id, owner_assigned_at, no_contact, next_step(_at), opted_out_at, merged_into, **contact_id → contacts**, first_source, created_by, updated_by. **No phone, email, response or prayer column.**
- `hulc_person_contacts` (PK person_id) — whatsapp_e164 `^\+[1-9][0-9]{6,14}$` (**unique unless `shared_phone`**), email (lower-case), shared_phone, guardian_name, guardian_whatsapp_e164, guardian_relationship `parent|guardian|other`.
- `hulc_captures` — one per add: person_id (**NULL on an out-of-scope match**, D4), night_id, campus_id, source `connect_card|host_added|after_the_night`, **idempotency_key** (**required** by `hulc_capture`, unique, `[A-Za-z0-9_-]{16,100}`; missing or bad format → `22023`), consent_given (true only when the person ticks it themselves), consent_text_id, consent_wording (required when consent_given), captured_by, submitted_first_name, **submitted_last_name**, **submitted_email** (typed values on a match; they do not overwrite the person), matched_person_id (internal; never shown to a host), **consent_attested_by_host** (NOT NULL DEFAULT false), **attested_by** (FK to `users`, nullable; required when attested; `host_added` only — see below).
- `hulc_held_answers` — pending faith responses and prayer text for an out-of-scope match, or for a consented connect card on an opted-out person, keyed by capture and the person. **Full access only.** *(D4 / reconnect, provisional)*
- `hulc_reconnect_requests` — held "wants to reconnect" row (person_id, capture_id, resolved_at/by). **Captains and national admins in scope, or FFSA admin**, not hosts or core-team owners. Resolved by `hulc_reverse_opt_out`. *(provisional)*
- `hulc_person_responses` — capture_id, response `gave_life|recommitted|healed|wants_to_join|need_prayer|just_visiting`; unique (capture_id, response). person_id / night_id are copied from the capture by trigger.
- `hulc_person_private` — prayer needs (kind `prayer_need`, body 1–2000).
- `hulc_timeline` — append-only; written **only by triggers**.
- `hulc_contact_log` — channel `whatsapp|call|sms|in_person|other`, note.
- `hulc_access_log` — append-only; action `view_person|view_private|view_contact|export`.

## 3. Writes

| what | how |
|---|---|
| Regions, campuses, role grants / revokes, consent texts, nights, night hosts, QR links | **service role** (Backend), after checking the caller |
| Capture (connect card, host adds guest, paper list) | **`hulc_capture(p jsonb)`, service role only** (§4). One call, one transaction. For host add / paper list, first call `hulc_can_run_night(night_id)` (or `hulc_role_covers(campus)`) **with the user's session**. Pass `captured_by` = the acting user so the timeline gets the actor. |
| Owner, stage, side state, next step, contact log, access log, counters, gaps, close night | **RPCs below, with the user's session** |

**CRM at capture (Jack D2).** Backend calls `upsertContactWithDedup` with
name + WhatsApp + email **only**, then stores the id in
`hulc_people.contact_id`. Never write responses, prayer needs, stage or a
faith-implying label/activity to contacts. **Minors get no CRM row**
(`CHECK hulc_people_minor_no_crm`); do not put the guardian in contacts.

**Under-18s (Jack: guardian allowed).** For `is_minor` people:
`hulc_person_contacts.whatsapp_e164` / `email` must be NULL (HU005); use
`guardian_*`. No responses or prayer needs (HU005). Guardian columns on an
adult → HU006. Owner must be a captain / national admin (HU002).

**Dedupe.** Normalise to E.164 in TS (`normalizePhoneE164`) before calling.
`hulc_capture` does the rest: the same non-shared WhatsApp = the same
person, the capture is added to them (`outcome = 'matched'`, merged people
follow `merged_into`). A `merged_into` chain longer than 5 hops raises
`22023 merge_chain_too_long`; a cycle raises `22023 merge_chain_loop`
(it does not stop silently at 5 and attach to a merged-away person).
On a match, a newly typed last name or email is kept on the capture
(`submitted_last_name`, `submitted_email`) and does **not** overwrite the
person. Offline retries: reuse the same `idempotency_key` (required;
missing or bad format → `22023`); a repeat returns `already_saved` with
the original ids. The unique-violation race (two phones saving the same
number at once) is handled inside the call.

**Trigger-maintained columns** (don't set them): `hulc_people.region_id`
(follows campus), `owner_assigned_at`, `opted_out_at` (follows
`side_state = 'opted_out'`), stage `new ⇄ assigned` on owner set/clear.

## 4. RPCs

All `SECURITY DEFINER`, `search_path = ''`, EXECUTE for `authenticated`
and `service_role`, never anon. Mutating RPCs **need a user session**
(with the service role, `auth.uid()` is NULL → `42501`).

| RPC | rule | returns |
|---|---|---|
| `hulc_caller_has_role(p_roles text[] = NULL)` | any live role **except `member`** when `p_roles` is NULL; false for deactivated users | boolean |
| `hulc_role_covers(p_campus_id, p_region_id = NULL, p_roles = NULL)` | caller holds a live role covering the area | boolean |
| `hulc_core_team_cap()` | constant 5 | integer |
| `hulc_person_access(p_person_id)` | see §1 | `'full'｜'inbox'｜'host'｜null` |
| `hulc_can_see_person` / `hulc_can_see_private(p_person_id)` | access not null / = 'full' | boolean |
| `hulc_can_see_night` / `hulc_can_run_night` / `hulc_caller_hosts_night(p_night_id)` | see §1; run = admin, national admin / captain in scope, live host | boolean |
| `hulc_assign_owner(p_person_id, p_owner_user_id \| null)` | captain / national admin / FFSA admin: anyone eligible, or NULL (back to inbox). Core team: only themselves, only from the inbox. | `hulc_people` row |
| `hulc_set_stage(p_person_id, p_stage, p_side_state = NULL)` | `full` access. `p_side_state` NULL = **keep**, `'clear'` = clear, else set. **Opted-out people are locked** (22023 `opt_out_locked`); use `hulc_reverse_opt_out`. Moving someone back to active can raise `HU001`. | `hulc_people` row |
| `hulc_set_next_step(p_person_id, p_next_step, p_next_step_at = NULL)` | `full` | `hulc_people` row |
| `hulc_log_contact(p_person_id, p_channel, p_note = NULL, p_mark_contacted = true)` | `full`; refused if opted out / merged; moves `new`/`assigned` → `contacted` | contact log id |
| `hulc_log_access(p_person_id, p_action)` | view_person: any access; view_private / view_contact: `full`; export: national admin / FFSA admin | void |
| `hulc_owner_load(p_campus_id)` | FFSA admin, national admin / captain / core team covering campus | rows `(user_id, roles[], active_count, cap \| null, at_cap)` for live campus-scoped captain / core_team / follow_up_helper grants. Names come from `users` (Backend). |
| `hulc_set_count(p_night_id, p_kind, p_value)` | can run night; night not closed. Absolute value (idempotent). | integer |
| `hulc_night_gap_status(p_night_id)` | can see night | rows `(kind, counted, added, explained, missing)` for the 4 gap kinds. **Note:** a late `after_the_night` capture (still accepted on a closed night) that carries responses with that `night_id` changes the closed night's `added` figure. |
| `hulc_explain_gap(p_night_id, p_kind, p_reason, p_quantity = 1, p_note = NULL)` | can run night; not closed; quantity ≤ missing. `counted_by_mistake` lowers the counter. | gap id |
| `hulc_bump_count(p_night_id, p_kind, p_delta)` | same rights as `hulc_set_count`. Atomic `value = clamp(value + delta, 0, 100000)`, row-locked. `1 ≤ abs(delta) ≤ 1000` else `22023`. **Not idempotent** (an offline replay counts twice; replay with `hulc_set_count`). Creates the counter if missing. | new value (integer) |
| `hulc_night_capture_counts(p_night_id)` | anyone who can see the night | one row `(people_added, connect_card, host_added, after_the_night)`; counts only |
| `hulc_host_night_people(p_night_id)` | can run the night (live host, captain / national admin in scope, FFSA admin) | rows `(person_id, capture_id, first_name, campus_id, night_id, stage, source, captured_at)`, **one per in-scope person** (earliest capture at the night) plus **one row per out-of-scope capture** with `person_id` and `stage` NULL and `first_name` = the name the host typed (campus is the night's campus, never the matched person's home campus). Adults only, not opted out, not merged, for in-scope rows. **The only way a host sees people.** *(D2/D3/D4 provisional)* |
| `hulc_lookup_whatsapp(p_whatsapp_e164, p_night_id = NULL, p_campus_id = NULL)` | **service role only.** Same scope rule as `hulc_capture`. Use this instead of a raw SELECT on `hulc_person_contacts` for an "already connected" path. | zero rows if no match; otherwise `(person_id, owner_user_id, campus_id, out_of_scope_match)`. Out of scope: all three ids NULL, flag true. *(D4 provisional)* |
| `hulc_reverse_opt_out(p_person_id, p_reason)` | **captain / national admin covering the person, or FFSA admin.** Reason 1–500 chars (blank → `22023`). Person must be opted out (`22023` if not). Clears side_state, keeps owner and stage, **resolves open `hulc_reconnect_requests`** for the person, writes a timeline row `opt_out_reversed` with the reason. Can raise `HU001` if the owner is a capped core member at 5. *(D1 provisional)* | `hulc_people` row |
| `hulc_close_night(p_night_id)` | can run night; refuses while any `missing > 0`. Re-closing returns the same summary. | row `(night_id, closed_at, people_added, with_owner, waiting_for_owner)` |

### `hulc_capture(p jsonb)` — service role only

`SECURITY DEFINER`, `search_path = ''`, EXECUTE for `service_role` only
(revoked from public, anon and authenticated). One transaction. Input keys
are in `HulcCaptureInput` (`db-types.ts`). Returns one row
`(person_id, outcome, owner_user_id, capture_id, contact_id, out_of_scope_match, reconnect_requested)`,
where `outcome` is `created | matched | already_saved`. New columns are
appended; Backend reads them by name.

Order of work: repeat key → return the saved capture (and the same flags);
else night checks (exists, campus follows the night, **closed night refuses
`connect_card` / `host_added` with HU004**, `after_the_night` still allowed;
`scheduled`, `open`, `ended` accept); else WhatsApp match (national,
non-shared, adult). **In-scope** (the person's `campus_id` is not distinct
from the night's campus, or from `campus_id` when there is no night) → add
the capture to that person as before. **Out-of-scope (D4, provisional)** →
the capture **stays on the night** with `person_id` NULL, `matched_person_id`
set (internal), `submitted_first_name` = the name that was typed; the call
returns `person_id` and `owner_user_id` NULL, `out_of_scope_match` true,
`capture_id` set, `contact_id` NULL. Answers and prayer are **not** written
onto the person; they are held in `hulc_held_answers` (full access only). A
timeline row `out_of_scope_capture` is written on the matched person
(`from_value` = capture id, `to_value` = `held_answers`), visible only with
full access. Else no match → insert `hulc_people` → `hulc_person_contacts`
→ `hulc_captures` → `hulc_person_responses` → `hulc_person_private`.

A matched **in-scope** person who has **opted out** keeps the new capture
row but gets no new responses or prayer need written onto the person,
unless a reconnect request applies (below). A `contact_id` passed with an
in-scope match is stored only if the person has none (and is not a minor).
The call never writes `contacts`. `p.match_other_campus` is accepted and
**ignored**: the earlier `no_night` placement (move the capture off the
night onto the person's campus) was superseded by D4.
`p.self_consent_reopen` is also accepted and **ignored** (a no-op), so
Backend may still send it; Lead withdrew automatic reopen because a public
resubmit does not prove ownership.

**Host-attested consent** (provisional, pending Jack; Lead's default).
`p.consent_attested_by_host` and `p.attested_by`. Allowed **only** for
`source = host_added` and only with a `night_id`. **Not** allowed for
`after_the_night` (that source can be filed with no night, or against a
closed night, so there is no live host to attest) or for `connect_card`.
`attested_by` must be the caller (`auth.uid()`) or `captured_by`, and must
be a live host of that night (listed on `hulc_night_hosts` with a live
`host` grant) or a captain covering the night's campus; anything else is
`22023` (wrong source, no night, missing or mismatched `attested_by`) or
`42501` (not a live host or captain). `consent_given` stays false unless
the person ticks consent themselves — attestation never counts as
`consent_given` (answers gating, the reconnect rule, and the minor rules
all look at `consent_given` only).

**Reconnect request** (provisional, pending Jack). When a matched person
(in-scope or out-of-scope) is opted out, `consent_given` is true and
`source` is `connect_card`: the person **stays opted out**; this card's
answers are held in `hulc_held_answers`; a `hulc_reconnect_requests` row
is created; a `reconnect_requested` timeline row is written
(`from_value` = capture id, `to_value` = `wants to reconnect`); the call
returns `reconnect_requested` true. Out-of-scope matches still return no
`person_id` / `owner_user_id` and the host sees only the typed name.
The reconnect row is visible only to captains and national admins whose
area covers the person, or an FFSA admin — not to hosts or the core-team
owner. Only `hulc_reverse_opt_out` (captain / national admin / FFSA admin,
reason required) clears the opt-out; it also marks every open reconnect
request for that person as resolved. Held answers are not auto-applied
(no confirm RPC in this revision). A minor gets no reconnect request and
no held faith data.

No confirm RPC is included in this revision: a captain with full access
can see the held answers and the timeline row; attaching them to the
person can be a later RPC.

Races: calls with the same key or number are serialised by advisory locks;
the unique indexes remain the final word, and a unique violation inside
the call is retried as a match (up to 3 attempts) after undoing the failed
attempt, so a losing call leaves no orphan `hulc_people` row.

Errors: `22023` bad input (unparseable uuid / number, missing `source` or
`first_name`, unknown night or consent text, campus ≠ night's campus);
`HU004` night closed; `HU005` / `HU006` minor rules (checked before any
write); `23514` CHECK (bad enum, E.164, key format, consent without
wording, minor with `contact_id`); `23503` unknown `captured_by` /
`contact_id` / `consent_text_id`; `42501` for any caller but the service
role.

Consent is **optional for everyone**: a minor with `consent_given = false`
and no consent text is accepted (the only CHECK is "if consent is given, the
wording snapshot is stored").

Gap maths: `missing = max(counted − added − explained, 0)`, where
`added` = responses of that kind on captures at the night and `explained`
excludes `counted_by_mistake` (that one already lowered the count).
`in_room` is not compared.

"Active" person (for the cap): owned, not merged, not opted out, stage ≠
`rooted`, side_state NULL or `meetup_needed`.

## 5. Error codes

PostgREST returns these in `error.code`. Messages start with the
snake_case name; map to plain copy in Backend (never show DB text).

| SQLSTATE | name | when |
|---|---|---|
| `HU001` | `owner_at_cap` | core team member already has 5 active people (captains / national admins exempt) |
| `HU002` | `owner_not_eligible` | owner has no live owner role covering the person (or a minor given to non-captain) |
| `HU003` | `night_has_gaps` | close refused; `details` = `kind=missing,…` |
| `HU004` | `night_closed` | counter / gap change on a closed night; `hulc_capture` `connect_card` / `host_added` on a closed night |
| `HU005` | `minor_field_not_allowed` | phone / email / response / prayer for an under-18 |
| `HU006` | `guardian_only_for_minor` | guardian fields on an adult |
| `HU008` | `append_only` | update / delete on timeline or access log (the service role gets `42501` first: it has no UPDATE / DELETE grant) |
| `HU009` | `person_not_contactable` | assign / log contact on an opted-out or merged person |
| `42501` | `forbidden` | not signed in, inactive, or not allowed (also anon / no grant) |
| `P0002` | `not_found` | not found **or not visible** (ids don't leak) |
| `22023` | `invalid_input` | bad RPC argument (negative count, quantity > missing, bad bump delta, blank reversal reason, …). `opt_out_locked:` = `hulc_set_stage` on an opted-out person; `not_opted_out:` = reversal on a person who has not opted out |
| `40001` | `serialization_failure` | cap check under `REPEATABLE READ` / `SERIALIZABLE` lost a race with another assignment: retry |
| `23505` | `duplicate` | same WhatsApp (not shared), same idempotency key, duplicate grant |
| `23514` | `check_violation` | bad enum / format / shape |

## 6. Not in phase 1 data (follow-ups)

- Host role expiry on close (set `expires_at` = night + 7 days): Backend
  sets `expires_at` at invite for now; automation is Phase 2.
- Rhythms, attendance, milestones, tours, breaks, partner churches,
  templates, guide pages, pulse, one-on-ones (Phase 2–3).
- Split / merge of people (Phase 2): Backend must clear the merged-away
  person's WhatsApp before setting `merged_into`.
- Opt-out deletion of story / answers / notes after the retention period
  (period not decided).
- RLS helpers are row-at-a-time plpgsql; fine for campus-sized lists. If
  inbox lists grow past a few thousand rows, revisit.

## 7. Review fixes and decisions in this revision

| # | where | fix |
|---|---|---|
| MF1 | `480` `hulc_caller_hosts_night` | now `hulc_user_role_covers(h.user_id, campus, NULL, ARRAY['host'])`: a `night_hosts` row only counts with a live **host** grant. A member / core team row listed as host no longer runs or sees the night. |
| MF2 | `482` `hulc_set_stage` | NULL side state keeps it, `'clear'` clears, an opted-out person raises `22023 opt_out_locked` for everyone (including FFSA admin). |
| MF3 | `481` `hulc_people_before_write` | cap is checked whenever a row **becomes active** for a capped core owner (inactive → active as well as owner change). |
| N1 | `481` | the check first locks the owner's live `core_team` role rows with `SELECT … FOR UPDATE` in id order (it does **not** bump the grant's `updated_at`) and upserts a `hulc_core_cap_locks` row (the write that makes REPEATABLE READ / SERIALIZABLE raise `40001`; `SELECT FOR UPDATE` alone would not). |
| N2 | `479` `hulc_user_role_covers`, `hulc_caller_has_role`; `480` night helpers; `482` `hulc_owner_load` | false for deactivated users; a deactivated user is not eligible as owner (`HU002`) and is not listed in owner load. |
| N3 | `479` trigger `hulc_roles_revoke_expired` | BEFORE INSERT revokes an expired-unrevoked grant with the same user / role / area, so re-granting works and the audit row stays. (Chosen over a cron or deleting rows; `now()` cannot be in an index predicate.) |
| N4 | `481` | flipping `is_minor` to true while a **non-captain** owns the person is **rejected** (`HU002`; reassign first), and with adult-only data present is rejected (`HU005`). Nothing is silently cleared. |
| N5 | `481` | `hulc_access_log` and `hulc_timeline`: `REVOKE UPDATE, DELETE, TRUNCATE` from `service_role`; the guard trigger now also blocks DELETE on the access log for the table owner. A timeline delete is allowed only by FK cascade when the person row is gone (POPIA delete). |
| N6 | `479` / `481` | member has no reads; people / capture / response policies are `full`/`inbox` only. Own role rows stay readable (Backend needs `listOwnRoles`). |
| N7 | `rls.test.ts` | opt-in `HULC_RLS_DB_TEST=1`, throwaway DB named `hulc_rls_test_<pid>_<time>`, dropped in `finally`. |

**Decisions (provisional, pending Jack).**

- **D1.** Only a captain or national admin whose area covers the person, or an FFSA admin, reverses an opt-out, via `hulc_reverse_opt_out` (reason required, written to the timeline). `hulc_set_stage` never leaves `opted_out`; the owner can still *opt a person out*.
- **D2.** Hosts get host-level fields only. Host list: `person_id, capture_id, first_name, campus_id, night_id, stage, source, captured_at`. Differences from Lead's suggestion: `person_id` and `capture_id` are included (the app needs a key; neither reveals more than the row), and `source` ("how added") and `stage` are included because the mockups' guest list shows them. Left out: last name, `next_step`, `contact_id`, school, residence, home church, phone, responses, owner. Core inbox sees `next_step`, not prayer needs.
- **D3.** A core member who is also a host of a night sees *other core members'* people from that night at host level only; any `full` / `inbox` access comes only through the normal rules. Revoking the host grant removes the host level at once.
- **D4.** Phone matching stays national. A match is **out of scope** when the person's `campus_id` is distinct from the night's campus (or from `campus_id` when there is no night), including region-inbox and national-inbox people at a campus night. The capture stays on the night; the host sees only the typed name, with `person_id` and `stage` NULL. `p.match_other_campus` is a no-op (the earlier `no_night` idea is superseded). Answers are held, not written onto the person. No confirm RPC in this revision. The same redaction applies to `hulc_lookup_whatsapp` (service role only). A raw service-role `SELECT` on `hulc_person_contacts` would still see the person — Backend must not use one for a host-facing "already connected" path.
- **Reconnect (provisional).** A public resubmit does not reopen an opted-out person. A consented `connect_card` match files a held reconnect request instead, in-scope and out-of-scope alike. `p.self_consent_reopen` is a no-op, kept so Backend may still send it. Only `hulc_reverse_opt_out` clears the opt-out and resolves open requests.

**Other choices Jack or Review may veto.**

- A closed night refuses connect cards and host adds in the database (`HU004`), not just in Backend. Ended nights accept them (late cards). `after_the_night` is still accepted on a closed night; if it carries responses for that night, it **changes the closed night's `added` gap figure** (`hulc_night_gap_status`).
- Under-18s are not shown in the host list (counts include them).
- `hulc_owner_load` still has no residence / year of study: neither exists on `users` or `hulc_roles` (checked in the repo and read-only against prod's catalog). `hulc_people` has `residence` and `year_of_study` for **newcomers** only.

## 8. What Backend (#844) must change

1. **Capture:** replace the multi-step insert chain, retry and orphan cleanup (`store.ts` about lines 200–290) with one `rpc("hulc_capture", { p })` on the service client. Map `outcome` to created / matched / already_saved. Stop catching `23505` for number or key. Still create the CRM contact first (name + contacts only, adults only) and pass `contact_id`, or let `hulc_capture` run without it. Handle `out_of_scope_match` (null `person_id` / `owner_user_id`; show the typed name; do not treat it as a known person). `match_other_campus` is a no-op; you can drop the pre-lookup + "call with the person's campus and no night_id" workaround, or keep it — an in-scope call is unchanged. For "already connected" before the call, use `hulc_lookup_whatsapp`, never a raw SELECT on `hulc_person_contacts` (that leaks an out-of-scope person). You may still send `self_consent_reopen`; it is a no-op. Map `reconnect_requested` on a consented connect card that matches an opted-out person (they stay opted out; a captain must reverse). Add a captain view of `hulc_reconnect_requests`.
2. **Host reads:** hosts can no longer `SELECT` `hulc_people`, `hulc_captures` or responses. Use `hulc_host_night_people(night)` for guest lists and `hulc_night_capture_counts(night)` for counts. The `store.ts:357` `user.from("hulc_captures").select("source")` count must become the counts RPC. `getPersonForAssign` returns null for a host.
3. **Counters:** use `hulc_bump_count` for tap-to-add; keep `hulc_set_count` for replays.
4. **Opt-out:** `hulc_set_stage` with an opted-out person now throws `22023 opt_out_locked`. Add a captain action calling `hulc_reverse_opt_out(person, reason)` (reason required in the UI). `p_side_state` omitted now **keeps** the side state; send `'clear'` to clear it.
5. **Roles:** `hulc_caller_has_role()` is false for members and deactivated users; nothing to send, but `viewerHasLiveHulcRole` expectations change. A grant over an expired one now succeeds.
6. **Error mapping:** `HU002` on flipping a person to under-18 with a core owner; `22023` (`opt_out_locked`, `not_opted_out`, blank reason, missing / bad `idempotency_key`, `merge_chain_too_long`, `merge_chain_loop`, bad host attestation); `42501` when `attested_by` is not a live host or captain for the night; `40001` (retry once) on assign / reactivate under non-default isolation; `HU004` from `hulc_capture` on a closed night. `idempotency_key` is required on every `hulc_capture` call. Host-attested consent (`consent_attested_by_host`, `attested_by`) is `host_added` only and does not set `consent_given`.
7. **Types:** import `HulcCaptureInput`, `HulcCaptureResult`, `HulcHostPerson` and the new RPC entries from `db-types.ts`.
