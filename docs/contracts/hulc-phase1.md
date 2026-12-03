# HULC phase 1 — data contract (Hub Data ⇄ Hub Backend)

Status: **draft, not applied**. Migrations `479`–`484` are on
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
>
> **Revision 5** adds `hulc_confirm_reconnect` (by request id),
> `hulc_attach_held_capture`, `hulc_night_held_captures` (D4b), expanded
> host attestation, `close_night.people_added` aligned with the counts
> RPC, D5 (hosts only see what they typed), D6 (public card response is
> identical in every case) and D7 (no host attestation for under-18s).
> Existing RPC signatures, including `hulc_capture` and `hulc_close_night`,
> are unchanged. All of this is provisional, pending Jack.
>
> **Revision 7** (MF-A–D, Lead defaults, Backend delta-3). `483` is
> patched in place (nothing is applied) and `484` adds backend-support
> RPCs. Existing RPC signatures, including `hulc_capture`,
> `hulc_close_night`, `hulc_night_gap_status`, `hulc_assign_owner` and
> `hulc_host_night_people`, stay compatible so #844 / #845 stay
> compatible. Lead's defaults in this round are provisional, pending
> Jack. What Backend must change is listed exactly in §8.

> **Revision 8** (Review R5 BLOCK MF-1–3, N1–N5; Lead defaults; Backend
> items from #847 r2). `482`, `483` and `484` are patched in place
> (nothing is applied). What changes for Backend, in short:
> `hulc_lock_invite` is **dropped** and replaced by the service-role pair
> `hulc_invite_grant` / `hulc_invite_rollback` (§4); `hulc_ensure_night_link`
> rotate is **captain+ in SQL** and refuses a closed night (`HU004`);
> `hulc_accept_agreement` accepts **only the current version**
> (`hulc_current_agreement_version()`); host-level `people_added` is
> **one per typed number**; `Card guest` is for **host-level** callers
> only (a captain or above covering the night's campus sees real names of
> in-scope people); the confirm / attach gate and the capture redaction
> are **per row, scoped**, not "any captain"; pgcrypto is called as
> `extensions.gen_random_bytes` (prod layout). Provisional, pending Jack.
> §8 lists the Backend changes exactly.
>
> **Revision 10** (Review confirm/attach reason order, 483 rollback
> leftover column, provisional, pending Jack). The `22023` reason check
> in `hulc_confirm_reconnect` and `hulc_attach_held_capture` runs
> **after the full scope check**, including `hulc_person_access` and
> the person-campus test — not only after the first night-or-person
> gate. A C2 captain who covers a C2 night whose capture matches a
> C1 person gets **`P0002`** for an empty reason and for a real
> reason, on confirm and on attach. A C1 captain who covers the
> person still gets **`22023`** for an empty reason. The 483 rollback
> also `DROP COLUMN IF EXISTS number_key` on `hulc_captures` (for a
> scratch DB that applied 483 when that column still lived on the
> table) before dropping `hulc_capture_number_keys`.
>
> **Revision 9** (Lead nits, provisional, pending Jack). The grouping
> key lives on a **private side table** `hulc_capture_number_keys`
> (RLS on, no policy, no grants to PUBLIC / anon / authenticated /
> service_role). It is not a column on `hulc_captures`, so client
> `SELECT *` cannot see it; only definer RPCs use it. **TODO:** switch
> to HMAC with a server-side secret later (optional per-night salt);
> do not put the secret in a migration or in this repo.
> `hulc_invite_rollback` still deletes only a `users` row the invite
> ledger created, never an older non-invite account, and now returns
> `(users_row_deleted, has_roles, status)` where `status` is
> `deleted` / `none` / `kept_not_invite` / `kept_referenced` /
> `has_roles`. A `kept_referenced` result means a restrict FK blocked
> the delete: Backend must keep the auth user. `hulc_invite_grant`
> raises `22023` if a `public.users` row already exists for
> `p_user_id` with a non-NULL email that is not `lower(trim(p_email))`
> (it selects only `email`). Confirm and attach check the reason
> (`22023`) after the scope gate, so an out-of-scope caller with an
> empty reason gets `P0002`.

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
  `hulc_host_night_people(night)` (§4): one row per capture (`capture_id`
  is the key), the typed first name for a host-added person, or the
  placeholder `Card guest` for every self-submitted `connect_card` /
  `after_the_night` card (whatever the age; no typed name). `person_id` and
  `stage` are always NULL. Not: last name, `next_step`, `contact_id`, school,
  residence, home church, phone, responses, owner, held answers. A core team
  member who is also a host of the night gets exactly this for *other core
  members'* people from that night (and still the normal `inbox` / `full`
  level for anyone their core role covers). Opted-out, minor, merged and
  out-of-scope captures are included so the list length equals the counts
  RPC (MF1 addendum; Data's call, for Review and Jack).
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
- `hulc_held_answers` — pending faith responses and prayer text for an out-of-scope match, or for a consented connect card on an opted-out person, keyed by capture and the person (`applied_at` / `applied_by` once attached). **The person-linked row is full access only** (the matched campus's captain, owner with full access, FFSA admin). The night's own campus captain reads the typed name and answers **without** the person link via `hulc_night_held_captures` (D4b). *(D4 / D4b / reconnect, provisional)*
- `hulc_reconnect_requests` — held "wants to reconnect" row (person_id, capture_id, resolved_at/by). **Captains and national admins in scope, or FFSA admin**, not hosts or core-team owners. Resolved by `hulc_confirm_reconnect` (that request) or `hulc_reverse_opt_out` (every open request for the person). *(provisional)*
- `hulc_person_responses` — capture_id, response `gave_life|recommitted|healed|wants_to_join|need_prayer|just_visiting`; unique (capture_id, response). person_id / night_id are copied from the capture by trigger; on an out-of-scope capture (`person_id` NULL) the trigger follows `matched_person_id` so answers can be attached without binding the capture to the person.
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
| `hulc_assign_owner(p_person_id, p_owner_user_id \| null)` | captain / national admin / FFSA admin: anyone eligible, or NULL (back to inbox). Core team: only themselves, only from the inbox. **The person's current owner may also pass NULL** to release them to the inbox. The 481 people trigger writes the `owner_changed` timeline row; the RPC does not insert a second one. **NULL (release) keeps `next_step` and clears `next_step_at`** (a date for an owner who is gone is stale); the same trigger writes a `next_step_changed` row when it was set. A core-team caller who is not the owner cannot release someone else's person, or an unowned one (strict NULL logic, `IS NOT DISTINCT FROM`). *(484, provisional)* | `hulc_people` row |
| `hulc_set_stage(p_person_id, p_stage, p_side_state = NULL)` | `full` access. `p_side_state` NULL = **keep**, `'clear'` = clear, else set. **Opted-out people are locked** (22023 `opt_out_locked`); use `hulc_reverse_opt_out`. Moving someone back to active can raise `HU001`. | `hulc_people` row |
| `hulc_set_next_step(p_person_id, p_next_step, p_next_step_at = NULL)` | `full` | `hulc_people` row |
| `hulc_log_contact(p_person_id, p_channel, p_note = NULL, p_mark_contacted = true)` | `full`; refused if opted out / merged; moves `new`/`assigned` → `contacted` | contact log id |
| `hulc_log_access(p_person_id, p_action)` | view_person: any access; view_private / view_contact: `full`; export: national admin / FFSA admin | void |
| `hulc_owner_load(p_campus_id)` | FFSA admin, national admin / captain / core team covering campus | rows `(user_id, roles[], active_count, cap \| null, at_cap)` for live campus-scoped captain / core_team / follow_up_helper grants. Names come from `users` (Backend). |
| `hulc_set_count(p_night_id, p_kind, p_value)` | can run night; night not closed. Absolute value (idempotent). | integer |
| `hulc_night_gap_status(p_night_id)` | can see night | rows `(kind, counted, added, explained, missing)` for the 4 gap kinds. **"added"** is the **same for every caller and every match type** (new, matched, opted-out, out-of-scope, merged), so closing never depends on who asks. It counts a response once per capture **by typed number** (captures with no number, a shared phone or a minor count one each) at this night: a `hulc_person_responses` row, or an unapplied `hulc_held_answers` row whose `responses` array contains that kind (out-of-scope and opted-out guests who ticked a response therefore count, so the night can close). After confirm or attach, the held row is applied and the same answers live on `hulc_person_responses`, so `added` does not jump. `prayer_need` text does not count as `need_prayer`. **Note:** a late `after_the_night` capture (still accepted on a closed night) that carries responses with that `night_id` still changes the closed night's `added` figure. |
| `hulc_explain_gap(p_night_id, p_kind, p_reason, p_quantity = 1, p_note = NULL)` | can run night; not closed; quantity ≤ missing. `counted_by_mistake` lowers the counter. | gap id |
| `hulc_bump_count(p_night_id, p_kind, p_delta)` | same rights as `hulc_set_count`. Atomic `value = clamp(value + delta, 0, 100000)`, row-locked. `1 ≤ abs(delta) ≤ 1000` else `22023`. **Not idempotent** (an offline replay counts twice; replay with `hulc_set_count`). Creates the counter if missing. | new value (integer) |
| `hulc_night_capture_counts(p_night_id)` | anyone who can see the night | one row `(people_added, connect_card, host_added, after_the_night)`; counts only. **`people_added` depends on the caller.** Captain / national admin / FFSA admin covering the night's campus (same scoped test as the capture redaction): distinct **people**, including the matched person on an out-of-scope capture: `count(DISTINCT hulc_follow_merged(COALESCE(person_id, matched_person_id)))`. **Host level** (everyone else who can see the night): **distinct typed numbers**, one per capture by number, never merged and never revealing a match (`hulc_capture_number_keys.number_key`, an md5 of the typed number; captures with no number, a shared phone or a minor count one each). Two different numbers that are the same person count as 2 for a host, 1 for a captain. |
| `hulc_host_night_people(p_night_id)` | can run the night (live host, captain / national admin in scope, FFSA admin) | rows `(person_id, capture_id, first_name, campus_id, night_id, stage, source, captured_at)`, **one per capture** so the list length always equals `connect_card + host_added + after_the_night` from `hulc_night_capture_counts` (opted-out, minor, merged and out-of-scope included). **`capture_id` is the key. `person_id` and `stage` are always NULL.** Campus is the night's campus. **`first_name`:** for **host-level callers** every self-submitted `connect_card` / `after_the_night` card is the placeholder `Card guest` (no typed name, whatever the age); a `host_added` person shows the name the host typed (`submitted_first_name`, or `Card guest` if none was stored). Never the stored person name (D5). **A captain / national admin / FFSA admin covering the night's campus** sees the real first name of **in-scope** people on card rows (those with a `person_id`); out-of-scope and unmatched rows stay `Card guest`. `person_id` and `stage` stay NULL for everyone. The under-18 `Guest` rule is dropped. `people_added` on the counts RPC can be lower than the list length when one number (host level) or one person (captain+) has more than one capture. Hosts never see held answers or matched-person details. **The only way a host sees people.** Signature unchanged. *(D2/D3/D4/D5 / MF1 addendum; Data's call, for Review and Jack, provisional)* |
| `hulc_night_held_captures(p_night_id)` | **captain of the night's own campus, national admin covering that campus, or FFSA admin** — not hosts, not core team, not the matched person's campus captain (unless they also cover the night's campus). | rows `(capture_id, night_id, source, captured_at, first_name, last_name, email, responses, prayer_need, applied_at)` for out-of-scope captures (`person_id` NULL) at the night. Typed name / last name / email and the held answers only — **no `person_id`, no `matched_person_id`, no home campus or other person details.** The matched campus's captain still sees the timeline entry, the person-linked `hulc_held_answers` row, and the reconnect path. *(D4b provisional)* |
| `hulc_lookup_whatsapp(p_whatsapp_e164, p_night_id = NULL, p_campus_id = NULL)` | **service role only.** Same scope rule as `hulc_capture`. **Do not use this on any host-facing path** (it would reveal a match and an owner). It stays in 483 for a later fix round; it is not dropped now. | zero rows if no match; otherwise `(person_id, owner_user_id, campus_id, out_of_scope_match)`. Out of scope: all three ids NULL, flag true. *(D4 provisional; stays until a later 483 fix)* |
| `hulc_reverse_opt_out(p_person_id, p_reason)` | **captain / national admin covering the person, or FFSA admin.** Reason 1–500 chars (blank → `22023`). Person must be opted out (`22023` if not). Clears side_state, keeps owner and stage, **resolves every open `hulc_reconnect_requests` row** for the person, and **in the same transaction attaches that person's in-scope held answers** (`capture.person_id IS NOT NULL`). Out-of-scope held answers stay held for `hulc_confirm_reconnect` / `hulc_attach_held_capture`. Writes a timeline row `opt_out_reversed` with the reason. Can raise `HU001` if the owner is a capped core member at 5. *(D1 + Lead 3 provisional)* | `hulc_people` row |
| `hulc_confirm_reconnect(p_request_id, p_reason)` | **Captains, national admins and FFSA admins only** (a live `captain` / `national_admin` grant covering *something*, or `is_admin`). Hosts and core-team owners cannot. The first check is the scoped gate (admin, or a captain / national admin covering the request's night campus or the live person's area): an unauthorised caller, including a C2 night captain on a C1 row, always gets **`P0002`**, whatever the row state — blank reason, already resolved, or a missing id included (MF-A). The `22023` reason check runs only after the **full** scope check (the first gate, then `hulc_person_access` and the person-campus test). A captain who covers the night but not the person (Review's C2 night / C1 person case) gets **`P0002`** for an empty reason and for a real reason. Callers who pass the full scope need a reason (1–500 chars, else `22023`). Takes the **request id**, not the person id. There is one open request per person; resubmits link their held answers to it. In one transaction: if the live person is still opted out, clear it (minors → `HU005`; `HU001` may fire and rolls everything back); attach **every** unapplied held capture linked to that request (and the request's own capture if still unapplied); resolve **that** request only; write `opt_out_reversed` (only when an opt-out was actually cleared) and `reconnect_confirmed` with the reason. Follows merged people. Already-resolved → `22023 already_resolved` (authorised callers only). Service role with no `auth.uid()` is still `42501` via `hulc_require_caller`. *(provisional)* | `hulc_people` row |
| `hulc_attach_held_capture(p_capture_id, p_reason)` | **Captains, national admins and FFSA admins only** (same first-gate as confirm). Core-team owners cannot, even with `full` access (Lead 2). An unauthorised caller, including a C2 night captain on a C1 row, always gets **`P0002`**, including a blank reason or an already-applied capture (MF-A). The `22023` reason check runs only after the **full** scope check (the first gate, then `hulc_person_access` and the person-campus test, using `person_id` or `matched_person_id`). A captain who covers the night but not the person gets **`P0002`** for an empty reason and for a real reason. Callers who pass the full scope need a reason (else `22023`). Attaches held answers from an out-of-scope capture that is **not** an open reconnect (`22023 use_confirm_reconnect` if it is). Does **not** set `capture.person_id`. Refused if the person is opted out (`22023 opt_out_locked`), already applied, a minor (`HU005`), or the capture is already attached — those `22023` / `HU005` codes are for authorised callers only. Timeline: `held_answers_attached`. *(provisional)* | `hulc_people` row |
| `hulc_close_night(p_night_id)` | can run night; refuses while any `missing > 0`. Re-closing returns the same summary. `people_added` **matches `hulc_night_capture_counts` for the same caller**: distinct people (incl. matched person) for captain+ covering the night's campus; **distinct typed numbers for host level**. **Host-level callers** (anyone else who can run the night) always see `with_owner = 0` and `waiting_for_owner = people_added`. Captains and admins see the real split, including owners of matched people. Gap **"added"** is a different metric — see `hulc_night_gap_status`. | row `(night_id, closed_at, people_added, with_owner, waiting_for_owner)` — signature unchanged |
| `hulc_add_count(p_night_id, p_kind, p_delta, p_idempotency_key)` | same rights, lock, floor and cap as `hulc_bump_count`. Key required, `[A-Za-z0-9_-]{16,100}`. A repeat key returns the stored result and changes nothing, even after the night closes (still requires `can_see` + `can_run` so it does not leak). A new key on a closed night is refused. Table `hulc_count_changes` is service-role only (no authenticated SELECT). *(484, provisional)* | stored integer |
| `hulc_accept_agreement(p_version)` | an active Hub user with a live HULC role, or `is_admin`. Version 1–100 characters after trim (blank → `22023`). **Only the current version is accepted** (`hulc_current_agreement_version()`); any other string, old, future or different case, is `22023 invalid_input`; a caller with no HULC role still gets `42501` first. Idempotent (`ON CONFLICT DO NOTHING`, keeps the original `accepted_at`). *(484, provisional)* | `hulc_confidentiality_acceptances` row |
| `hulc_current_agreement_version()` | signed-in users and the service role (not anon) | text. The **one place** the current agreement version lives (today the placeholder `2026-12-draft-1`, wording pending POPIA sign-off). **To bump:** ship a new migration that `CREATE OR REPLACE`s this function with the new string and nothing else; old acceptances stay and everyone re-accepts. Backend should read it instead of pinning its own constant. *(484, provisional)* |
| `hulc_display_names(p_user_ids uuid[])` | any caller `hulc_require_caller` accepts. Returns `(user_id, display_name)` only for requested ids the caller has a HULC reason to see (role-holders / grantees in their area, owners of people they can see, timeline actors on timeline rows the caller can see (the same visibility as the timeline, so a core-team member does not learn actors from rows they cannot read), and themselves). FFSA admins see every requested id. Unknown or unauthorised ids are omitted. `NULL` input → 0 rows. Never returns email, phone, or other `users` columns; the name column is `public.users.display_name`. **Follow-up (not in this revision):** an email or fallback label for grantees without a `display_name` is deferred; Backend keeps its own service-role lookup for that. *(484, provisional)* | rows `(user_id, display_name)` |
| `hulc_ensure_night_link(p_night_id, p_rotate = false)` | live host, captain in scope, national admin or FFSA admin (`hulc_can_run_night`). Creates the live per-night connect-link token if missing; **`rotate = true` needs a captain or national admin covering the night's campus, or an FFSA admin, else `42501`** (a host can call with `rotate = false`). The night row is locked (`FOR UPDATE` via `hulc_lock_open_night`), so two first callers never raise `23505` (the second gets the first's link) and a **closed night is refused with `HU004`**. Order of errors: `P0002` (cannot see the night), `42501` (cannot run it / rotate), `HU004`. Tokens are 32-character base64url from `extensions.gen_random_bytes(24)`. Authenticated still has no direct SELECT on `hulc_connect_links`. Other nights' tokens are never returned. *(484, provisional)* | `hulc_connect_links` row |
| `hulc_invite_grant(p_email, p_user_id, p_role, p_campus_id, p_region_id, p_night_id, p_expires_at, p_granted_by, p_note)` | **service role only.** One transaction: advisory lock `hashtext('hulc_invite:' \|\| lower(trim(email)))`; inserts the `public.users` row `(id, email lower-cased)` if missing (a ledger row in `hulc_invite_users` records that this call created it); looks for a **live** grant (not revoked, not expired) for the same user + role + area and returns it with `created = false` (a later non-null `p_expires_at` than an existing non-null expiry extends it); otherwise inserts the `hulc_roles` row; for `host` + `p_night_id` also inserts `hulc_night_hosts` (`ON CONFLICT DO NOTHING`, also on the idempotent path). Scope: both campus and region set → `22023`; campus → campus scope; region → region; neither → national. `p_night_id` only for `host`, and the night's campus must equal `p_campus_id` (`22023`). Blank email, null user, bad role → `22023`. If a `public.users` row already exists for `p_user_id` with a non-NULL email that is not `lower(trim(p_email))` (compared case-insensitively after trim) → `22023`. The check `SELECT`s only `u.email`, never the whole `users` row. **Concurrent invites for one email serialise: exactly one `created = true`.** `p_user_id` is the auth user id (Backend creates the login first). | rows `(id, user_id, role, scope_type, region_id, campus_id, granted_by, granted_at, expires_at, revoked_at, revoked_by, note, created_at, updated_at, created)` |
| `hulc_invite_rollback(p_user_id, p_email)` | **service role only.** Same lock. Deletes the `public.users` row **only** if this flow created it (ledger) and the email matches, **and the user has no `hulc_roles` row at all** (any role, live or revoked, refuses). A `foreign_key_violation` (`23503`) or `restrict_violation` (`23001`) on the delete is caught: the row is kept and `status = 'kept_referenced'`. Never touches `auth.users`. | row `(users_row_deleted boolean, has_roles boolean, status text)`. `status` is one of `deleted` (row removed), `none` (no `users` row existed), `kept_not_invite` (an older non-invite row, or an email mismatch, was kept), `kept_referenced` (a restrict FK blocked the delete), `has_roles` (any `hulc_roles` row exists). **Backend deletes the auth user only when `status` is `deleted` or `none`. If `status` is `kept_referenced`, `kept_not_invite` or `has_roles`, Backend must keep the auth user.** |
| `hulc_lock_invite(p_email)` | **Dropped in 484** (an advisory transaction lock cannot span separate supabase-js RPC calls). Use `hulc_invite_grant`. | — |
| `hulc_find_auth_user_by_email(p_email)` | **service role only.** Exact case-insensitive match on `auth.users` (`lower(email) = lower(p_email)`). Returns only `id` and the `app_metadata` marker `#845` checks (`hulc_invite`): true only when that JSON value is the boolean `true`. Does not return email or the rest of `app_metadata`. No match or a blank email → 0 rows. **When more than one `auth.users` row matches, rows are returned in `created_at, id` order** (return shape unchanged). Use this instead of a `listUsers` scan for invite reuse. *(484, provisional; requested after Review's #845 r3)* | rows `(id, hulc_invite)` |

`hulc_confidentiality_acceptances` (`user_id`, `version`, `accepted_at`, PK `(user_id, version)`) is readable by the user themselves, FFSA admin / super_admin (`is_admin`), and live national admins. Captains do not read other users' rows (Lead default). No direct writes. *(484, provisional)*

`hulc_invite_users` (`user_id` PK → `public.users` ON DELETE CASCADE, `created_at`) is the invite ledger: RLS on, no policy, service role only. It exists so `hulc_invite_rollback` only ever deletes a `users` row an invite created. `public.users` needs only `(id, email)` from the invite flow (prod: `id` is the only NOT NULL column without a default; `hulc_invite_grant` never reads whole `users` rows). `hulc_capture_number_keys` (`capture_id` PK → `hulc_captures` ON DELETE CASCADE, `number_key` md5 of the typed number) is the private grouping table for host-level counts. No row is stored for minors, shared phones or no number. It is returned by no RPC. RLS is on, there is no policy, and there are **no grants** to PUBLIC, anon, authenticated or service_role: only definer RPCs (running as the table owner) can read or write it. A client `SELECT number_key` on `hulc_captures` fails because the column does not exist (`42703`); a `SELECT` on the side table is `42501`. **TODO:** replace md5 with HMAC using a server-side secret later (optional per-night salt). Do not put the secret in a migration or in this repo. *(483 / 484, provisional)*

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
row but gets no new responses or prayer need written onto the person
(MF-B, provisional): the answers are **always held** (including
`host_added` and a card without consent) so the gap can close, and are
never shown to the host. A consented `connect_card` also files a
reconnect request (below). A `contact_id` passed with an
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
`attested_by` must be the caller (`auth.uid()`) or `captured_by`. For a
service-role `hulc_capture` call, `auth.uid()` is NULL, so `attested_by`
must equal `captured_by`. Who may attest: a live host of that night
(listed on `hulc_night_hosts` with a live `host` grant), a captain
covering the night's campus, a **national admin covering the campus**, or
an **FFSA admin / super_admin** (they do not need to be a live host or
captain). Everyone else keeps the previous rule (`42501`). Wrong source,
no night, or a missing / mismatched `attested_by` is `22023`. A host
**cannot attest consent for an under-18** (`HU005`, D7) — the same
minor-field rule as phone, email, responses and prayer. `consent_given`
stays false unless the person ticks consent themselves — attestation never
counts as `consent_given` (answers gating, the reconnect rule, and the
minor rules all look at `consent_given` only). *(provisional)*

**Reconnect request** (provisional, pending Jack). When a matched person
(in-scope or out-of-scope) is opted out, `consent_given` is true and
`source` is `connect_card`: the person **stays opted out**; this card's
answers are held in `hulc_held_answers`; one open `hulc_reconnect_requests`
row is filed per person (a later consented card links its held answers to
that request and does not write another timeline row); a
`reconnect_requested` timeline row is written on the first request
(`from_value` = capture id, `to_value` = `wants to reconnect`); the call
returns `reconnect_requested` true. Out-of-scope matches still return no
`person_id` / `owner_user_id` and the host sees only the typed name.
The reconnect row is visible only to captains and national admins whose
area covers the person, or an FFSA admin — not to hosts or the core-team
owner. `hulc_confirm_reconnect(request_id, reason)` (same callers, reason
required) is the path that, in one transaction, clears the opt-out (when
still set), attaches **every** unapplied held capture linked to that
request, resolves that request, and writes `opt_out_reversed` (if an
opt-out was cleared)
and `reconnect_confirmed`. `hulc_reverse_opt_out` still clears the opt-out
and marks **every** open request for the person as resolved, and now also
attaches that person's **in-scope** held answers in the same transaction
(`capture.person_id IS NOT NULL`). Out-of-scope held answers stay held
for `hulc_confirm_reconnect` / `hulc_attach_held_capture` (captains,
national admins and FFSA admins only; reason required); the capture
stays `person_id` NULL so hosts still see only `Card guest` or the typed
host-added name. A minor gets no reconnect request and no held faith data.

**Host-path and public-card response (D6, provisional, pending Jack).**
D6 now covers **every host path**, not only the public connect card:
host-added, after-the-night, and the public card. The response must be
**identical in every case** — no created vs matched, no owner, and the
same error order and counts. `#844` must not show any match outcome or
owner on host screens. When `auth.uid()` is set and the caller is not an
FFSA admin, or a national admin / captain **covering the night's campus**
(per row, not "any captain"), `hulc_capture` itself redacts the
return to `person_id` / `owner_user_id` / `contact_id` NULL, `outcome`
`'created'`, `out_of_scope_match` false, `reconnect_requested` false;
`capture_id` is kept. The service role (no uid) still returns the full
row so Backend can use it on captain / follow-up paths, but **must not
relay `outcome`, `person_id`, `owner_user_id`, `contact_id`,
`out_of_scope_match` or `reconnect_requested` on any host path.** A
thank-you (or equivalent) is the same for created, matched, already
saved, opted-out and out-of-scope. `hulc_lookup_whatsapp` stays
service-role only and **must not be used on host-facing paths**, even in
redacted form. `hulc_capture` stays service-role only (hosts have no
EXECUTE).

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
| `HU005` | `minor_field_not_allowed` | phone / email / response / prayer for an under-18; also host attestation for an under-18 (D7) |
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
- **D4.** Phone matching stays national. A match is **out of scope** when the person's `campus_id` is distinct from the night's campus (or from `campus_id` when there is no night), including region-inbox and national-inbox people at a campus night. The capture stays on the night; the host sees only the typed name, with `person_id` and `stage` NULL. `p.match_other_campus` is a no-op (the earlier `no_night` idea is superseded). Answers are held, not written onto the person. The same redaction applies to `hulc_lookup_whatsapp` (service role only). A raw service-role `SELECT` on `hulc_person_contacts` would still see the person — Backend must not use one for a host-facing "already connected" path.
- **D4b (provisional).** The captain of the **night's own campus** (plus a national admin covering that campus, or an FFSA admin) can see held out-of-scope entries via `hulc_night_held_captures`: the typed name and the held answers, with no person link, `person_id`, or matched person's details, so they can follow up. Hosts cannot. The matched campus's captain keeps the timeline entry, the person-linked held-answers row, and the reconnect path — those are unchanged.
- **D5 (provisional).** Hosts only ever see a non-identifying list. `hulc_host_night_people` uses the placeholder `Card guest` for every self-submitted `connect_card` / `after_the_night` card (whatever the age) and the typed name for `host_added`. The list shape is the same for every source and every match outcome. `person_id` and `stage` are always NULL. Hosts do not see held answers, match outcome, or owner.
- **MF1 addendum / F1b (provisional; uniform host list is the default).** The host list returns every capture at the night, including opted-out, minor, merged and out-of-scope, so its length always equals the sum of the source counts from `hulc_night_capture_counts`. Rows are keyed by `capture_id`. **Lead 1 (provisional):** every self-submitted card shows `Card guest` with no name, whatever the age; the separate under-18 `Guest` rule is dropped. A `host_added` person shows the name the host typed.
- **D6 (provisional).** Every host path (the public card, host-added, and after-the-night) is identical: no created vs matched, no owner, and the same error order and counts. `#844` must not show any match outcome or owner on host screens. Do not use `hulc_lookup_whatsapp` on host-facing paths. Service-role `hulc_capture` still returns the full row for Backend, who must not relay those fields on a host path.
- **D7 (provisional).** A host cannot attest consent for an under-18 (`HU005`). Same minor-field rule as phone, email, responses and prayer.
- **Reconnect (provisional).** A public resubmit does not reopen an opted-out person. A consented `connect_card` match files a held reconnect request instead, in-scope and out-of-scope alike. There is **one open request per person**: a later consented card (fresh idempotency key) still creates a capture and held answers, links them to the existing open request (`hulc_held_answers.request_id`), returns `reconnect_requested = true`, and does not write another `reconnect_requested` timeline row. After that request is resolved, a later opted-out resubmit may file a new one. `p.self_consent_reopen` is a no-op, kept so Backend may still send it. `hulc_confirm_reconnect` (by request id) attaches **every** unapplied held capture linked to that request and clears the opt-out. `hulc_reverse_opt_out` clears the opt-out, resolves every open request, and attaches in-scope held answers in the same transaction; out-of-scope held stay held. Confirm and attach are captains / national admins / FFSA admins only; unauthorised callers get `P0002` (MF-A / Lead 2). Core-team owners cannot attach.

**Other choices Jack or Review may veto.**

- A closed night refuses connect cards and host adds in the database (`HU004`), not just in Backend. Ended nights accept them (late cards). `after_the_night` is still accepted on a closed night; if it carries responses for that night, it **changes the closed night's `added` gap figure** (`hulc_night_gap_status`). Confirming or attaching held answers that were already counted toward `added` does not change it.
- Under-18s are on the host list so it matches the counts (MF1 addendum / F1b). Every self-submitted card, including a minor, is `Card guest`; a host-added person shows the typed name. Lead default, pending Jack.
- `hulc_owner_load` still has no residence / year of study: neither exists on `users` or `hulc_roles` (checked in the repo and read-only against prod's catalog). `hulc_people` has `residence` and `year_of_study` for **newcomers** only.

## 8. What Backend (#844) must change

Exactly what Backend must change in this revision (plus earlier items still in force):

1. **Capture, every host path (D6).** Replace the multi-step insert chain, retry and orphan cleanup (`store.ts` about lines 200–290) with one `rpc("hulc_capture", { p })` on the service client. **Do not show any match outcome or owner on host screens** — not the public connect card, not host-added, not after-the-night. Do not map `outcome` (**no `created` / `matched` / `already_saved` mapping on any host path**), `person_id`, `owner_user_id`, `contact_id`, `out_of_scope_match` or `reconnect_requested` into any host-facing HTTP/UI response. The thank-you (or equivalent) and the error order / counts must be identical whether the number was new, matched, opted-out or out-of-scope. Service-role `hulc_capture` still returns the full row (when no `auth.uid()` is set) so captain / follow-up paths can use those fields privately. **Backend must not rely on the database to redact for host paths**: call it with the service role and never relay those fields to a host. Stop catching `23505` for number or key. Still create the CRM contact first (name + contacts only, adults only) and pass `contact_id`, or let `hulc_capture` run without it. `match_other_campus` and `self_consent_reopen` are no-ops; you may still send them. **Do not call `hulc_lookup_whatsapp` on any host-facing path** (and never a raw SELECT on `hulc_person_contacts`). Add a captain view of `hulc_reconnect_requests`. The `hulc_capture` signature is unchanged.
2. **Host list and close summary.** Hosts can no longer `SELECT` `hulc_people`, `hulc_captures` or responses. Use `hulc_host_night_people(night)` for guest lists and `hulc_night_capture_counts(night)` for counts. The list is **one row per capture**, keyed by `capture_id`; `person_id` and `stage` are always NULL. **`first_name` is `Card guest` for every self-submitted `connect_card` / `after_the_night` card at host level, whatever the age** (drop the under-18 `Guest` rule); a captain / national admin / FFSA admin covering the campus gets real first names for in-scope people. A `host_added` row shows the name the host typed. Do not key the guest list on `person_id` or expect adults-only / one-row-per-person. The list length equals `connect_card + host_added + after_the_night`, not necessarily `people_added` (one person can have more than one capture; `people_added`: distinct people (incl. the matched person) for captain+ covering the campus, **distinct typed numbers for host level** — state it as such in the UI and do not try to reconcile the two). The `store.ts:357` `user.from("hulc_captures").select("source")` count must become the counts RPC. `getPersonForAssign` returns null for a host. On `close_night`, a host-level caller always sees `with_owner = 0` and `waiting_for_owner = people_added`; captains and admins see the real owner split.
3. **Counters:** use `hulc_bump_count` for tap-to-add; use **`hulc_add_count(night, kind, delta, idempotency_key)`** when the client has an idempotency key (repeat returns the stored result, including on a closed night). Keep `hulc_set_count` for absolute replays.
4. **Opt-out and held answers.** `hulc_set_stage` with an opted-out person throws `22023 opt_out_locked`. Add a captain action calling `hulc_reverse_opt_out(person, reason)` (reason required in the UI); on a same-campus person this now also attaches in-scope held answers in the same transaction (out-of-scope held stay held). **`hulc_confirm_reconnect` and `hulc_attach_held_capture` are captains, national admins and FFSA admins only — not core-team owners, not hosts.** Unauthorised callers always get **`P0002`**, even with a blank reason or an already-resolved / already-applied row; do not map those as `22023` for them. Authorised callers still get `22023` for `already_resolved` / `already_applied` / blank reason / `use_confirm_reconnect` / `opt_out_locked`. Add a night-campus-captain view of `hulc_night_held_captures(night)` (D4b: typed name + answers, no person link; the night's captain can see `applied_at`). `p_side_state` omitted now **keeps** the side state; send `'clear'` to clear it.
5. **Roles:** `hulc_caller_has_role()` is false for members and deactivated users; nothing to send, but `viewerHasLiveHulcRole` expectations change. A grant over an expired one now succeeds. For invites, create the auth login, then call **`hulc_invite_grant(...)`** (service role) instead of inserting `users` / `hulc_roles` / `hulc_night_hosts` yourself; it is one transaction, idempotent (`created = false` for a repeat) and serialised per email. If a later step fails, call **`hulc_invite_rollback(user, email)`** and delete the auth user **only when `status` is `deleted` or `none`**. If `status` is `kept_referenced` (a restrict FK blocked the delete), `kept_not_invite` or `has_roles`, keep the auth user. A pre-existing `users` row whose email does not match the invite is `22023` from `hulc_invite_grant`. **`hulc_lock_invite` no longer exists.** To find a bare auth login by email (the #845 reuse check), call **`hulc_find_auth_user_by_email(email)`** (service role): it returns `(id, hulc_invite)` only, where `hulc_invite` is the `app_metadata.hulc_invite` marker (`true` only when that JSON value is the boolean true). Do not scan `listUsers` or read the rest of `app_metadata`.
6. **Error mapping:** `HU002` on flipping a person to under-18 with a core owner; `22023` (`opt_out_locked`, `not_opted_out`, `already_resolved`, `use_confirm_reconnect`, `already_applied`, `no_held_answers`, blank reason, missing / bad `idempotency_key`, `merge_chain_too_long`, `merge_chain_loop`, bad host attestation) — **authorised confirm/attach callers only** for the already-resolved / already-applied / blank-reason cases; `P0002` for unauthorised confirm/attach; `42501` when `attested_by` is not allowed to attest for the night (hosts, captains, national admins covering the campus, and FFSA admin / super_admin may; scoped admin / core still cannot) and when service role calls confirm with no uid; `HU005` when attesting an under-18 (D7); `40001` (retry once) on assign / reactivate under non-default isolation; `HU004` from `hulc_capture` on a closed night. `idempotency_key` is required on every `hulc_capture` call. Host-attested consent (`consent_attested_by_host`, `attested_by`) is `host_added` only and does not set `consent_given`.
7. **Types and 484 RPCs:** import `HulcCaptureInput`, `HulcCaptureResult`, `HulcHostPerson`, `HulcNightHeldCapture`, `HulcCountChangesRow`, `HulcConfidentialityAcceptanceRow`, `HulcDisplayName` and the new RPC entries (`hulc_add_count`, `hulc_accept_agreement`, `hulc_display_names`, `hulc_ensure_night_link`, `hulc_invite_grant`, `hulc_invite_rollback`, `hulc_current_agreement_version`, `hulc_find_auth_user_by_email`) from `db-types.ts`. Use `hulc_display_names` instead of selecting `users` rows for names in HULC UI. Use `hulc_ensure_night_link` to create or rotate a night's connect-link token (do not SELECT `hulc_connect_links` as the user). Use `hulc_accept_agreement` with the value of `hulc_current_agreement_version()` (any other version is `22023`; map it to `agreement_outdated`); captains do not read other users' acceptances. `hulc_assign_owner(person, NULL)` is allowed when the caller is the person's current owner (or captain+); it keeps `next_step`, clears `next_step_at`, and the trigger writes the timeline. `hulc_ensure_night_link(rotate := true)` is enforced in SQL (captain+ covering the campus, else `42501`); a closed night gives `HU004`. Everything in Revision 8's header applies to counts, close and the guest list (host level vs captain+).
