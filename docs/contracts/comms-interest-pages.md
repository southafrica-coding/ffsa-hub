# Contract: Communications interest sign-up pages (data layer)

Migration **510** (`supabase/migrations/510_comms_interest_pages.sql`, rollback in `supabase/rollbacks/`).
Migration **511** (`supabase/migrations/511_comms_interest_audience_guard.sql`, stacked on 510) adds the marketing guard, section 10.
Status: DRAFT, not applied anywhere. Owner: Hub Data. Backend builds the API against this, UI builds the pages against the API.

A staff member creates an **interest page** at `/interest/<slug>`, tied to a **label** (a topic, e.g. "Missions Trips").
A visitor fills in the form; the server finds or creates a **contact** and records a **sign-up** (`comms_interest_signups`).
Every sign-up adds the page's **label** to the contact, whether or not the visitor ticked "Keep me updated". The optional tick only decides **marketing consent** for that topic: `keep_updated` plus a `consent_events` row when ticked.

## 1. Tables

### `public.comms_interest_pages`

| column | type | null | default | notes |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `slug` | text | no | | unique. 3 to 60 chars, lowercase, `^[a-z0-9]+(-[a-z0-9]+)*$`. Public URL is `/interest/<slug>` |
| `label_id` | uuid | no | | FK `labels(id)` ON DELETE RESTRICT. The topic label added to the contact on every sign-up |
| `title` | text | no | | 1 to 120 chars |
| `blurb` | text | yes | | up to 2000 chars. Short intro text, plain text |
| `cover_image_url` | text | yes | | https URL only, up to 2048 chars (same rule as `events.hero_image_url`, 473). Upload to the public `campaign-images` bucket and store the public URL |
| `form_definition` | jsonb | no | minimal form (below) | validated by `comms_interest_form_is_valid()`; max 64 KB |
| `opens_at` | timestamptz | yes | | null = open from creation |
| `closes_at` | timestamptz | yes | | null = never closes. Must be after `opens_at` when both set |
| `is_closed` | boolean | no | `false` | staff kill switch; wins over dates |
| `created_by` | uuid | yes | | FK `users(id)` ON DELETE SET NULL |
| `created_at` | timestamptz | no | `now()` | |
| `updated_at` | timestamptz | no | `now()` | set by trigger on every update |

### `public.comms_interest_signups`

| column | type | null | default | notes |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `page_id` | uuid | no | | FK `comms_interest_pages(id)` ON DELETE RESTRICT (close a page instead of deleting one that has sign-ups) |
| `contact_id` | uuid | no | | FK `contacts(id)` ON DELETE CASCADE (erasing a contact erases its sign-ups) |
| `answers` | jsonb | no | `'{}'` | JSON object keyed by question `id`. Max 20 KB. The server validates values against the page's questions before writing |
| `keep_updated` | boolean | no | `false` | the optional "Keep me updated" tick. `false` = saved with NO marketing consent for this topic |
| `consent_text` | text | yes | | snapshot of the tick wording shown to this person when `keep_updated` is true (POPIA evidence). Up to 500 chars |
| `source` | text | yes | | the `?src=` tag. 1 to 64 chars, no control characters. Server trims and sets null when empty or too long |
| `created_at` | timestamptz | no | `now()` | |
| `updated_at` | timestamptz | no | `now()` | trigger |

`unique (page_id, contact_id)`: a repeat sign-up is an **upsert** (`onConflict: 'page_id,contact_id'`), never a second row.

## 2. `form_definition` JSON shape (version 1)

```json
{
  "version": 1,
  "fields": {
    "first_name": { "show": true,  "required": true,  "label": "First name" },
    "last_name":  { "show": true,  "required": false, "label": "Last name" },
    "email":      { "show": true,  "required": true,  "label": "Email" },
    "phone":      { "show": false, "required": false, "label": "Phone / WhatsApp" }
  },
  "questions": [
    { "id": "church", "type": "text", "label": "Which church do you attend?", "required": false },
    {
      "id": "interest_area",
      "type": "single_choice",
      "label": "What are you most interested in?",
      "help": "Pick one",
      "required": true,
      "options": [
        { "value": "short_term", "label": "Short-term trips" },
        { "value": "long_term",  "label": "Long-term" }
      ]
    }
  ],
  "wording": {
    "submit_label": "Sign me up",
    "consent_label": "Keep me updated about this",
    "consent_help": "We will email you news about this topic. You can unsubscribe any time.",
    "success_message": "Thank you, we have your details.",
    "closed_message": "This sign-up is closed. Thank you for your interest."
  }
}
```

Rules enforced in the database (`comms_interest_form_is_valid`):

- `version` is the number `1`. New shapes get a new version and a new function branch.
- `fields` has exactly the four keys `first_name`, `last_name`, `email`, `phone`; each is `{show: boolean, required: boolean, label?: string 1-80}`. `required` cannot be true when `show` is false.
  `first_name` must be shown and required. At least one of `email` or `phone` must be shown and required, so a contact can always be matched or created.
- `questions` is an array (0 to 30). **Array order is display order.** Each question:
  - `id`: `^[a-z][a-z0-9_]{0,39}$`, unique within the form. It is the key in `signups.answers`. Never change an id once sign-ups exist (re-labelling is fine).
  - `type`: one of `text`, `textarea`, `single_choice`, `multi_choice`, `yes_no`, `number`, `date`.
  - `label`: 1 to 200 chars. `required`: boolean. `help`: optional string up to 300 chars.
  - `options`: required for `single_choice` and `multi_choice` (2 to 30 items of `{value, label}`; `value` matches `^[a-z0-9][a-z0-9_-]{0,39}$` and is unique; `label` 1 to 120). Must be absent or empty for other types.
  - Answer value shapes the server should store: `text`/`textarea` string (max 2000), `single_choice` the option `value`, `multi_choice` an array of option values, `yes_no` boolean, `number` number, `date` `YYYY-MM-DD` string.
- `wording`: `submit_label` (1-60), `consent_label` (1-200), `success_message` (1-500), `closed_message` (1-500) required; `consent_help` optional (up to 500).
- No other keys are allowed at any level (unknown keys are rejected so typos do not silently pass).

Default for new pages (the "minimal form"): first name + email shown and required, last name shown and optional, phone hidden, no questions, English wording as in the example.

## 3. When is a page "open"

```
NOT is_closed
AND (opens_at  IS NULL OR opens_at  <= now())
AND (closes_at IS NULL OR closes_at >  now())
```

Computed in the database. The public view only returns rows that are open at query time.

## 4. Public read interface (anon and signed-in)

`public.v_comms_interest_pages_public` (view). Columns: `slug`, `title`, `blurb`, `cover_image_url`, `form_definition`, `opens_at`, `closes_at`.

```ts
supabase.from('v_comms_interest_pages_public').select('*').eq('slug', slug).maybeSingle()
```

- Returns **only open pages**. A closed, not-yet-open or unknown slug returns no row. (Decided, see section 9: a closed page shows its closed message via a server read; not-yet-open pages and drafts show "not available".)
- Does not expose `id`, `label_id`, `created_by`, `is_closed`, or timestamps other than `opens_at`/`closes_at`.
- It is an owner-rights view (not security_invoker) on purpose: anon has no grant on the base table. The view only contains the columns above and the open filter, and is `security_barrier`.
- Closed message: the view cannot show it (open pages only). The server reads the page with the service role; see section 9.
- The server needs `id` and `label_id` to write sign-ups; it reads them from the table with the service role by `slug`, re-checking openness itself, or uses the view first and then the table.

## 5. Writes and access

- **Anon and signed-in non-staff**: no direct access to either table. Sign-ups are written only by the server with the service role (service role bypasses RLS).
- **Staff** use the existing communications permissions (the same keys the campaigns and labels policies use):
  - read pages and read sign-ups: `is_admin()`, role `comms_admin`, `campaigns.read`, or `communications.manage_labels`.
  - create / edit / delete pages: `is_admin()`, role `comms_admin`, or `communications.manage_labels`. On insert `created_by` must be the caller.
  - sign-ups are read-only for staff sessions. Staff do not insert/update/delete sign-ups; erasure goes through the server.
- `communications.view` is not used: it is an orphan key (no row in `permissions`), see #514.

## 6. Semantics of the tick (`keep_updated`)

The server does this in one request handler. The database does not do it automatically.

1. Find or create the contact from the standard fields (match on normalised email, then phone).
2. Upsert the sign-up row (`page_id`, `contact_id`, `answers`, `keep_updated`, `consent_text`, `source`).
3. **Label, on every sign-up (ticked or not)**: add `contact_labels (contact_id, label_id = page.label_id, added_via = 'interest:<page slug>')` with INSERT ... ON CONFLICT DO NOTHING (`addLabelToContact`, which ignores duplicates). **`added_via` must start with `interest:`** (migration 511 also accepts the older exact value `interest_page`). The first source wins, so never update `added_via` on an existing label row, and if the label row already existed (the helper returns no inserted row) the person is not "interest-added" and is never excluded by the guard.
4. **Consent, only when ticked (`keep_updated = true`)**: insert one `consent_events` row:
   `kind = 'opted_in'` (or `'confirmed'` once double opt-in is done), `label_id = page.label_id`, `source = 'web_form'`, `evidence = {"page_slug": "...", "src": "...", "consent_text": "..."}`, and store the shown wording in `signups.consent_text`.
   (`consent_events.source` currently only allows the values in its check constraint; `'web_form'` is the right one today.)
   **If not ticked (`false`)**: do NOT write a consent event. The sign-up is saved with the label but with NO marketing consent for that topic.
5. A repeat sign-up must never withdraw consent. Recommended: on conflict set `keep_updated = existing OR new`. Withdrawal goes through the unsubscribe flow only.

Not yet on prod: the consent columns from #856 (migration 502: `contacts.consent_basis`, `consent_source`, `consent_at`). This migration does not depend on them. When 502 lands, the server can also set `contacts.consent_source` to the on-ramp value for new contacts.

## 7. `?src=` source tag

Free text tag from the URL (e.g. `?src=flyer-june`, `?src=qr-gate`). Server trims, strips control characters, truncates to 64 and stores null when empty. It is stored on the sign-up only (the latest sign-up wins on repeat).

## 8. Types

`src/types/database.ts` gains `comms_interest_pages`, `comms_interest_signups` (Tables) and `v_comms_interest_pages_public` (Views). `form_definition` and `answers` are typed `Json`; the app should define its own `InterestFormDefinition` type from section 2.

## 9. Decisions (Lead, 10 Dec 2026)

1. **Closed pages.** When the public view returns no row for a slug, the server reads `comms_interest_pages` with the service role and decides:
   - **Closed** (`is_closed = true`, or `closes_at <= now()`): return only `title` and `wording.closed_message`. Nothing else from the page.
   - **Not-yet-open** (`opens_at > now()`), or a slug that does not exist: show "not available". Never show closed content.
   - The public view stays open-pages-only.
   - There is no separate draft flag in 510. A page is public only when it is open, so a page staff have not published must be saved with `is_closed = true` (which shows the closed message) or with a future `opens_at` (which shows "not available"). If staff want unpublished pages hidden rather than shown as closed, use a future `opens_at`.
2. **Identity fields.** Every form keeps requiring first name plus at least one of email or phone (`comms_interest_form_is_valid`). The default `form_definition` is first name and email required, last name shown and optional, phone hidden.
3. **Deleting pages.** A page that has sign-ups cannot be deleted (FK `ON DELETE RESTRICT`); staff close it (`is_closed = true`) instead.

## 10. Marketing guard (migration 511, stacked on 510)

Problem: `v_campaign_audience` (v1, read by every send and the composer counts) mails all members of a campaign's labels when `contacts.marketing_status = 'subscribed'`, and `marketing_status` defaults to `'subscribed'`. An unticked sign-up gets the label, so without a guard it could be emailed.

511 changes `v_campaign_audience` only (columns, `security_invoker`, grants unchanged; comment extended). `v_campaign_audience_v2` and `campaign_audience_breakdown` (migration 505) get the same rules from **512** (section 11). The rule, per campaign label L:

- **Skipped:** a contact whose membership of L came from an interest sign-up (`added_via` = `interest:%` or `interest_page`), who has a sign-up on a page with label L, who never ticked `keep_updated` on ANY page with label L, and who has no in-force opt-in for L in `consent_events` (`opted_in` / `confirmed` with `label_id = L`, earlier OR later than the sign-up, not undone by a later `muted_topic` / `unsubscribed` / `objected` / `deleted_request` for L or for everything).
- **Not skipped:** anyone who already held L from another source (staff add, CSV, ticket, form, subscribe form, workflow) before or after: an unticked sign-up is not a withdrawal and does not override them. Anyone who ticked on any page for L. Anyone with an in-force opt-in.
- **Hand-picked contacts (`campaign_contacts`):** a campaign's topic is its labels. A hand-picked person is skipped when the rule holds for ANY label on that campaign. A hand-picked-only campaign with no labels has no topic, so nothing is skipped by this guard (their `marketing_status` still applies). Per-topic unsubscribes still do not apply to hand-picked people (existing behaviour, unchanged).
- Still applied exactly as before: global unsubscribe (except a valid topic allow, below), suppressions, per-topic unsubscribe for label members, `marketing_status = 'subscribed'`. Transactional mail does not read this view.
- Helpers `public.interest_topic_unconsented(contact_id, label_id)` and `public.interest_topic_allowed(contact_id, label_id)` (access check `public.comms_audience_caller_ok()`): SECURITY DEFINER, EXECUTE revoked from PUBLIC and anon, they only answer the service role, a direct admin connection, admin / super_admin / comms_admin and staff with `campaigns.read|draft|send`, `communications.send_emails|manage_labels`; anyone else gets 42501. The server does not need to call them.
- `public.contact_topic_optins (contact_id, label_id, granted_at, source, consent_event_id)`, PK `(contact_id, label_id)`: RLS on, staff read (admin, comms_admin, campaigns.read, communications.manage_labels, contacts.view), writes by the service role only (no write policy, no write grant to authenticated).
- Topic-only allow: a globally unsubscribed contact with a valid `contact_topic_optins` row for label L is mailed by campaigns aimed at L through labels, and nothing else. See Backend step 4.

### What Backend (server code) must do

1. Label every sign-up with `added_via = 'interest:<slug>'` (section 6). Do not use a different prefix.
2. **Unticked new contact:** create the contact with `marketing_status = 'pending'`, never `subscribed`. **Only a contact the interest flow itself created may move `pending` to `subscribed`, and only when they tick.** Never change `marketing_status` of an existing contact, and never touch `unsubscribed_all`, `bounced` or `complained`.
3. **Re-subscribe on tick (topic only).** A contact who earlier unsubscribed from THIS topic (a per-label `unsubscribes` row) and now ticks: delete only that label's `unsubscribes` row, add the label, write the `opted_in` event. Do not touch the global state. Careful: the trigger `contact_label_removal_records_unsubscribe` writes a per-label unsubscribe whenever a label row is deleted, and a global `unsubscribes` insert deletes ALL labels; do not remove other labels or insert opt-out rows as a side effect.
4. **Globally unsubscribed contact who ticks** (`marketing_status = 'unsubscribed_all'` and/or a global `unsubscribes` row) gets THAT topic only (design D, Lead 10 Dec 2026). With the service role, in this order:
   1. add `contact_labels (contact_id, label_id = page.label_id, added_via = 'interest:<slug>')` (no trigger removes it; the global trigger only runs on an `unsubscribes` insert);
   2. upsert the sign-up with `keep_updated = true` and `consent_text`;
   3. insert `consent_events` `kind = 'opted_in'`, `label_id = page.label_id`, `source = 'web_form'`, evidence as in section 6 (no double opt-in: the tick itself counts);
   4. insert `contact_topic_optins (contact_id, label_id = page.label_id, source = 'interest:<slug>', consent_event_id = <that event id>)` with `ON CONFLICT (contact_id, label_id) DO NOTHING`; if a per-label `unsubscribes` row exists for this label, delete only that row first;
   5. change nothing else: do NOT set `marketing_status = 'subscribed'`, do NOT delete the global `unsubscribes` row, do NOT insert per-label opt-outs for other labels.
   The view then mails them for campaigns aimed at that label only: not for other labels, not as a hand-pick. Bounced (`marketing_status = 'bounced'`) and suppressed addresses (hard bounce, complaint, manual) stay excluded whatever they tick, and `pending` contacts are not covered (step 2 applies to them).
   **Revocation is automatic** (database triggers, 511): an `unsubscribes` insert (global: all allow rows; per-label: that label), `marketing_status` changing to `unsubscribed_all` or `bounced`, or a `consent_events` insert of `unsubscribed` / `objected` / `deleted_request` (any or no label) or `muted_topic` (that label) at or after `granted_at`. Backstop: the view also ignores an allow row older than such an event. A repeat "unsubscribe from all" is a no-op on the unique global row, so the preferences route MUST keep writing its `unsubscribed` consent event (it does today).
   **Contact merge:** `contact_topic_optins` rows of the merged-away contact cascade away with it; the merge should re-point them (`INSERT ... SELECT target ... ON CONFLICT DO NOTHING`) like it does for `unsubscribes`.
5. `bounced` / suppressed / complained addresses stay excluded whatever they tick.
6. `enrollOnLabelAdded` (`src/lib/workflows/enroll-on-label.ts`): skip enrolling when the label was added by an interest sign-up and the guard rule holds (unticked, no in-force opt-in), so label-triggered workflow emails are held back too. The workflow runner is not changed.

## 11. Audience v2 (migration 512, needs 505 and 511)

512 replaces only `v_campaign_audience_candidates` (same columns, `security_invoker`, grants); `v_campaign_audience_v2` and `campaign_audience_breakdown(uuid)` read it and are not replaced.

- Label paths use the same guard and topic-only allow as v1.
- **List and segment paths are treated like hand-picks:** the campaign's labels are its topic; a person reached by a list or segment is blocked when the guard holds for any campaign label. A list-only or segment-only campaign with no labels has no topic, so nobody is blocked there (even a segment "has label L"; attach L to the campaign to make it the topic).
- New exclusion reason **`no_topic_consent`** (after `unsubscribed_label`, before `no_consent_basis`): every path that reaches them is muted or blocked by the guard.
- `unsubscribed` / `not_subscribed` are skipped when a valid topic allow applies through a campaign label that reaches them.
- For label and hand-picked campaigns v2 gives exactly the same recipients as v1 (tested). With no interest sign-ups and no allow rows every candidate row is as in 505.
- Roll back 512 before 511.


### Follow-up: v2 topics for lists and segments (Lead, 10 Dec 2026)

Lead decided: don't count a segment's `has_label` rules as topics in 512, and don't widen 512. In v2, lists and segments use the campaign's labels as the topic, so a segment-only campaign with a "has label L" rule and no campaign labels isn't guarded. This is recorded as a follow-up for whenever v2 becomes a send path. Sends and composer counts read v1 today.
