# Comms segments — data contract (migration 505)

For Hub UI and Hub Backend. Source of truth: `supabase/migrations/505_comms_segments.sql`.
Tests: `supabase/tests/comms_segments.sql`. Rollback: `supabase/rollbacks/505_comms_segments.sql`.

## Rule JSON

A rule is a **group** or a **leaf**. Unknown keys are rejected. Max nesting depth 5;
a group holds 1–50 rules.

Groups:

```json
{ "op": "and", "rules": [ <rule>, ... ] }
{ "op": "or",  "rules": [ <rule>, ... ] }
{ "op": "not", "rule": <rule> }
```

Leaves (`type` is required; ids are uuids, never names):

| Sentence in the UI | Leaf |
|---|---|
| has label X | `{"type":"has_label","label_id":"<uuid>"}` |
| is in list X | `{"type":"in_list","list_id":"<uuid>"}` |
| is not in list X | `{"op":"not","rule":{"type":"in_list","list_id":"<uuid>"}}` |
| attended event X | `{"type":"attended_event","event_id":"<uuid>","include_registered":false}` (`include_registered` optional, default false) |
| applied to school | `{"type":"applied_to_school","program_id":"<uuid>\|null","statuses":["accepted"]}` (both optional; 1–20 statuses) |
| lives in country | `{"type":"in_country","countries":["South Africa"]}` (1–50, case/space-insensitive) |
| opened an email in the last N days | `{"type":"opened_within","days":90}` (1–3650) |
| clicked an email in the last N days | `{"type":"clicked_within","days":30}` (1–3650) |
| consent basis is | `{"type":"consent_basis","values":["consent","existing_relationship"]}` (subset of `consent`, `existing_relationship`, `legacy_unverified`, `unknown`; `unknown` = not recorded) |

Event labels (including names with apostrophes) are matched by `label_id`, so
the label name never reaches SQL. No function builds SQL from the rule.

Meaning of each leaf:

- `attended_event`: an attendance record, or a checked-in ticket on an order
  the contact bought, or (when `include_registered`) a confirmed registration.
- `applied_to_school`: an application whose applicant email matches the
  contact's email (not removed).
- `opened_within` / `clicked_within`: an email (`channel = 'email'`) whose
  `opened_at` / `first_clicked_at` is in the window. `clicked_within` only
  looks at the first click on each email, so a click that comes after a later
  email's first click is never counted on its own.

## Tables

- `segments` (id, name 1–200 chars, description, rule jsonb, archived,
  created_by defaults to the caller, created_at, updated_at). A CHECK runs
  `segment_rule_is_valid(rule)`, so an invalid rule fails the insert with 23514.
  Archived segments still resolve; hide them in pickers.
- `campaign_lists (campaign_id, list_id)` and `campaign_segments (campaign_id, segment_id)`
  join tables, next to the existing `campaign_labels` and `campaign_contacts`.
  You cannot delete a segment while a campaign uses it (FK RESTRICT, 23503).
- `campaigns.require_consent_basis boolean default false`. When true, contacts
  whose consent basis is missing or `legacy_unverified` are excluded.

Who can do what (RLS, signed-in users only):

- Read segments: admin, comms_admin, `campaigns.read`, `campaigns.draft`,
  `communications.send_emails`, `communications.send_announcements`,
  `communications.manage_templates`.
- Create, edit or delete segments: the same list without `campaigns.read`.
- Join tables: any signed-in user can read; the campaign managers can write.
- Contacts are filtered by the caller's own access, because every function is
  SECURITY INVOKER. Someone who cannot see contacts gets empty results.

## Functions (call with `supabase.rpc`)

| Function | Returns | Notes |
|---|---|---|
| `segment_rule_is_valid(p_rule jsonb)` | boolean | For live form validation. |
| `segment_rule_contacts(p_rule jsonb)` | uuid[] | Raises 22023 for an invalid rule. |
| `segment_members(p_segment_id uuid)` | table(contact_id uuid) | Members of a saved segment. |
| `segment_members_preview(p_rule jsonb, p_limit int default 10)` | one row: total int, contact_ids uuid[] | Unsaved-rule preview. `p_limit` is clamped to 0–100. Ids are sorted by last name, first name. No exclusions applied, and no contact details returned; fetch names separately under normal RLS. |
| `campaign_audience_breakdown(p_campaign_id uuid)` | table(reason text, contacts int) | One row per reason that occurs, plus `included`. |

## Audience views

- `v_campaign_audience` (v1) is unchanged.
- `v_campaign_audience_v2 (campaign_id, contact_id, email, email_normalized, first_name, last_name)`
  is labels + lists + segments + hand-picked contacts, minus exclusions. For a
  labels-only campaign it matches v1 exactly.
- `v_campaign_audience_candidates (campaign_id, contact_id, via text[], exclusion_reason)`
  holds everyone the campaign would reach, with `via` drawn from
  `label|list|segment|contact`, and `exclusion_reason` NULL when included.

Exclusion reasons, checked in this order (first match wins):

1. `no_email`: no email address.
2. `suppressed_<reason>`, e.g. `suppressed_hard_bounce`, `suppressed_complaint`,
   `suppressed_manual`. The email is on the suppression list.
3. `unsubscribed`: a global unsubscribe.
4. `not_subscribed`: marketing status is not `subscribed`.
5. `unsubscribed_label`: the contact came in only through labels they
   unsubscribed from. A list, segment or hand-pick path still includes them.
6. `no_consent_basis`: only when `campaigns.require_consent_basis` is true.

## Engagement

`v_contact_engagement (contact_id, last_sent_at, last_delivered_at, last_opened_at,
last_clicked_at, last_bounced_at, emails_sent_90d, campaign_emails_sent_90d,
emails_opened_90d, emails_clicked_90d)` is a plain view over email messages
(`channel = 'email'`). A contact with no email messages has no row.

## Known limits and decisions (lead, 10 Dec 2026)

Permissions stay as they are. These notes do not change the schema or the behaviour.

- **comms_admin and contacts:** `comms_admin` needs `contacts.view` to resolve
  segments. Every function is SECURITY INVOKER, so a user who cannot read
  contacts gets empty results.
- **Schools and events access:** `applied_to_school` and `attended_event`
  depend on whether the caller can see schools or events data
  (applications, attendance, tickets, registrations). A comms user without
  that access can get empty results from these rules. Access will be settled
  when the segments UI is built.
- **Buyer vs attendee (`attended_event`):** there are no attendance records
  yet, so in practice this rule falls back on checked-in tickets credited to
  the order's buyer. For group orders the buyer is not always the attendee.
  This is a known limit.
- **Archived contacts:** 24 archived but still subscribed contacts stay
  included, which matches v1.

## Merge order

Merge #856 (`feat/comms-stats-consent`, migration 502) first. Then retarget
#860 (`feat/comms-segments`, migration 505) to `main` and merge it.
