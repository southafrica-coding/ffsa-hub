# Contract: Communications interest sign-up pages (data layer)

Migration **510** (`supabase/migrations/510_comms_interest_pages.sql`, rollback in `supabase/rollbacks/`).
Status: DRAFT, not applied anywhere. Owner: Hub Data. Backend builds the API against this, UI builds the pages against the API.

A staff member creates an **interest page** at `/interest/<slug>`, tied to a **label** (a topic, e.g. "Missions Trips").
A visitor fills in the form; the server finds or creates a **contact** and records a **sign-up** (`comms_interest_signups`).
If the visitor ticked "Keep me updated", the server also subscribes the contact to the page's label and records consent. The tick is optional.

## 1. Tables

### `public.comms_interest_pages`

| column | type | null | default | notes |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `slug` | text | no | | unique. 3 to 60 chars, lowercase, `^[a-z0-9]+(-[a-z0-9]+)*$`. Public URL is `/interest/<slug>` |
| `label_id` | uuid | no | | FK `labels(id)` ON DELETE RESTRICT. The topic the tick subscribes to |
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

- Returns **only open pages**. A closed, not-yet-open or unknown slug returns no row, so the page should show "not available".
- Does not expose `id`, `label_id`, `created_by`, `is_closed`, or timestamps other than `opens_at`/`closes_at`.
- It is an owner-rights view (not security_invoker) on purpose: anon has no grant on the base table. The view only contains the columns above and the open filter, and is `security_barrier`.
- Closed message: for a closed page the UI cannot read `wording.closed_message` through the view. If the product wants to show it, the server reads the page with the service role and returns only the closed message. (Decision for Lead.)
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
3. **If ticked (`true`)**: upsert `contact_labels (contact_id, label_id = page.label_id, added_via = 'interest_page')` and insert one `consent_events` row:
   `kind = 'opted_in'` (or `'confirmed'` once double opt-in is done), `label_id = page.label_id`, `source = 'web_form'`, `evidence = {"page_slug": "...", "src": "...", "consent_text": "..."}`.
   (`consent_events.source` currently only allows the values in its check constraint; `'web_form'` is the right one today.)
4. **If not ticked (`false`)**: do NOT add the label and do NOT write a consent event. The contact is saved only as someone who signed up for this page. It is not marketing consent for that topic.
5. A repeat sign-up must never withdraw consent. Recommended: on conflict set `keep_updated = existing OR new`. Withdrawal goes through the unsubscribe flow only.

Not yet on prod: the consent columns from #856 (migration 502: `contacts.consent_basis`, `consent_source`, `consent_at`). This migration does not depend on them. When 502 lands, the server can also set `contacts.consent_source` to the on-ramp value for new contacts.

## 7. `?src=` source tag

Free text tag from the URL (e.g. `?src=flyer-june`, `?src=qr-gate`). Server trims, strips control characters, truncates to 64 and stores null when empty. It is stored on the sign-up only (the latest sign-up wins on repeat).

## 8. Types

`src/types/database.ts` gains `comms_interest_pages`, `comms_interest_signups` (Tables) and `v_comms_interest_pages_public` (Views). `form_definition` and `answers` are typed `Json`; the app should define its own `InterestFormDefinition` type from section 2.
