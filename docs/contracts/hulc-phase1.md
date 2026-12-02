# HULC phase 1 — data contract (Hub Data ⇄ Hub Backend)

Status: **draft, not applied**. Migrations `479`–`482` are on
`feat/hulc-phase1-data` (draft PR into `feat/departments-services`).
Nothing is applied to prod or preview. Applying is Jack's call.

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
(`users.is_active = false`) see nothing.

### Roles and area scope (`hulc_roles`)

| role | allowed scope | notes |
|---|---|---|
| `national_admin` | national | covers everything |
| `captain` | region or campus | region covers all campuses in it. **No cap.** |
| `core_team` | campus | **cap of 5 active people** (see §4) |
| `host` | campus | give `expires_at` (plan: 7 days after the night) |
| `follow_up_helper` | campus | stage 2; can own people |
| `member` | campus | stage 2; no read access in phase 1 |

A row is **live** while `revoked_at IS NULL` and (`expires_at IS NULL` or
in the future). Inheritance: national ⊃ region ⊃ campus. One unrevoked
row per (user, role, area) — `23505` on a duplicate grant.
**Grants and revokes are service-role writes** (Backend checks the
caller is a national admin / captain in scope / FFSA admin first).

### Newcomer access levels (`hulc_person_access(person_id)`)

| level | who | person row | phone / email / guardian | captures + responses | prayer need | timeline, contact log |
|---|---|---|---|---|---|---|
| `full` | FFSA admin; national admin or captain covering the person; the **owner** while they hold a live core_team / follow_up_helper role covering the person | ✓ | ✓ | ✓ | ✓ | ✓ |
| `inbox` | core team covering the campus, person **unowned**, unmerged, not opted out, `inbox_scope = 'campus'` (Jack: captains **and** core team see the campus inbox) | ✓ | ✗ | ✓ | ✗ | ✗ |
| `host` | live host of a night where the person was captured | ✓ | ✗ | only for nights they host | ✗ | ✗ |
| `null` | everyone else | ✗ | ✗ | ✗ | ✗ | ✗ |

- **Under-18s** (`is_minor`): only `full` via captain / national admin /
  FFSA admin. Core team (even as owner) and hosts get `null`.
- Opted-out people leave the campus inbox (core team stop seeing them);
  captains still see them (the "do not contact" record).
- Core team do **not** see people owned by other core team members.
- Region-inbox people (`inbox_scope = 'region'`, no campus) are seen by
  region captains and national admins only.

### Other tables

| table | readable by |
|---|---|
| `hulc_regions`, `hulc_campuses`, `hulc_night_types`, `hulc_consent_texts` | FFSA admin or any live HULC role |
| `hulc_roles` | own rows; national admin / captain whose area covers the row; core team: campus-scoped rows at their campus; FFSA admin |
| `hulc_nights`, `hulc_night_hosts`, `hulc_night_counts`, `hulc_night_gaps` | `hulc_can_see_night`: FFSA admin; national admin / captain / core team covering the campus; live host of that night |
| `hulc_access_log` | FFSA admin, national admin |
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
- `hulc_captures` — one per add: person_id, night_id, campus_id, source `connect_card|host_added|after_the_night`, **idempotency_key** (unique, `[A-Za-z0-9_-]{16,100}`), consent_given, consent_text_id, consent_wording (required when consent_given), captured_by.
- `hulc_person_responses` — capture_id, response `gave_life|recommitted|healed|wants_to_join|need_prayer|just_visiting`; unique (capture_id, response). person_id / night_id are copied from the capture by trigger.
- `hulc_person_private` — prayer needs (kind `prayer_need`, body 1–2000).
- `hulc_timeline` — append-only; written **only by triggers**.
- `hulc_contact_log` — channel `whatsapp|call|sms|in_person|other`, note.
- `hulc_access_log` — append-only; action `view_person|view_private|view_contact|export`.

## 3. Writes

| what | how |
|---|---|
| Regions, campuses, role grants / revokes, consent texts, nights, night hosts, QR links | **service role** (Backend), after checking the caller |
| Capture (connect card, host adds guest, paper list): `hulc_people` + `hulc_person_contacts` + `hulc_captures` + `hulc_person_responses` + `hulc_person_private` | **service role** (Backend). For host add / paper list, first call `hulc_can_run_night(night_id)` (or `hulc_role_covers(campus)`) **with the user's session**. Set `created_by` / `updated_by` / `captured_by` to the acting user so the timeline gets the actor. |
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

**Dedupe.** Normalise to E.164 in TS (`normalizePhoneE164`) before
writing. A second person with the same WhatsApp → `23505` on
`hulc_person_contacts_whatsapp_uidx`; treat as "same person" (add a
capture to the existing person) unless the user marks a shared phone
(`shared_phone = true`). Offline retries: reuse the same
`idempotency_key`; `23505` on `hulc_captures_idempotency_key_key` means
"already saved".

**Trigger-maintained columns** (don't set them): `hulc_people.region_id`
(follows campus), `owner_assigned_at`, `opted_out_at` (follows
`side_state = 'opted_out'`), stage `new ⇄ assigned` on owner set/clear.

## 4. RPCs

All `SECURITY DEFINER`, `search_path = ''`, EXECUTE for `authenticated`
and `service_role`, never anon. Mutating RPCs **need a user session**
(with the service role, `auth.uid()` is NULL → `42501`).

| RPC | rule | returns |
|---|---|---|
| `hulc_caller_has_role(p_roles text[] = NULL)` | any live role (B0 `viewerHasLiveHulcRole`) | boolean |
| `hulc_role_covers(p_campus_id, p_region_id = NULL, p_roles = NULL)` | caller holds a live role covering the area | boolean |
| `hulc_core_team_cap()` | constant 5 | integer |
| `hulc_person_access(p_person_id)` | see §1 | `'full'｜'inbox'｜'host'｜null` |
| `hulc_can_see_person` / `hulc_can_see_private(p_person_id)` | access not null / = 'full' | boolean |
| `hulc_can_see_night` / `hulc_can_run_night` / `hulc_caller_hosts_night(p_night_id)` | see §1; run = admin, national admin / captain in scope, live host | boolean |
| `hulc_assign_owner(p_person_id, p_owner_user_id \| null)` | captain / national admin / FFSA admin: anyone eligible, or NULL (back to inbox). Core team: only themselves, only from the inbox. | `hulc_people` row |
| `hulc_set_stage(p_person_id, p_stage, p_side_state = NULL)` | `full` access | `hulc_people` row |
| `hulc_set_next_step(p_person_id, p_next_step, p_next_step_at = NULL)` | `full` | `hulc_people` row |
| `hulc_log_contact(p_person_id, p_channel, p_note = NULL, p_mark_contacted = true)` | `full`; refused if opted out / merged; moves `new`/`assigned` → `contacted` | contact log id |
| `hulc_log_access(p_person_id, p_action)` | view_person: any access; view_private / view_contact: `full`; export: national admin / FFSA admin | void |
| `hulc_owner_load(p_campus_id)` | FFSA admin, national admin / captain / core team covering campus | rows `(user_id, roles[], active_count, cap \| null, at_cap)` for live campus-scoped captain / core_team / follow_up_helper grants. Names come from `users` (Backend). |
| `hulc_set_count(p_night_id, p_kind, p_value)` | can run night; night not closed. Absolute value (idempotent). | integer |
| `hulc_night_gap_status(p_night_id)` | can see night | rows `(kind, counted, added, explained, missing)` for the 4 gap kinds |
| `hulc_explain_gap(p_night_id, p_kind, p_reason, p_quantity = 1, p_note = NULL)` | can run night; not closed; quantity ≤ missing. `counted_by_mistake` lowers the counter. | gap id |
| `hulc_close_night(p_night_id)` | can run night; refuses while any `missing > 0`. Re-closing returns the same summary. | row `(night_id, closed_at, people_added, with_owner, waiting_for_owner)` |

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
| `HU004` | `night_closed` | counter / gap change on a closed night |
| `HU005` | `minor_field_not_allowed` | phone / email / response / prayer for an under-18 |
| `HU006` | `guardian_only_for_minor` | guardian fields on an adult |
| `HU008` | `append_only` | update / delete on timeline or access log |
| `HU009` | `person_not_contactable` | assign / log contact on an opted-out or merged person |
| `42501` | `forbidden` | not signed in, inactive, or not allowed (also anon / no grant) |
| `P0002` | `not_found` | not found **or not visible** (ids don't leak) |
| `22023` | `invalid_input` | bad RPC argument (negative count, quantity > missing, …) |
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
