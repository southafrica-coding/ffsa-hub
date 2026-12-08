# Operations — plan

Draft, 23 Nov 2026. Nothing built yet. This is the shape of the thing and the order we'd build it in.

## What it's for

One place where the operations team can see what needs attention across the base, so nothing falls through the cracks and everyone knows what's happening. It is **not** a tool for checking up on people: no per-person scores, no "who closed the most", no red names. Things that are stuck show as *stuck*, not as *someone's fault*.

Three rhythms carry it:

1. **Every morning (07:00)** — a Slack message per area: what came in yesterday, what's on today, what has gone quiet. Buttons right in Slack: *Done · Inspected · Needs more time · Add a note*.
2. **Every week** — a summary built automatically for the operations meeting: what got done, what's new, what's still open, by area.
3. **At the meeting** — tasks are given to a person with a deadline. That person gets their own reminders (and only that person).

## The eight areas

Operations becomes one module in the sidebar with eight tabs. Where the Hub already has the thing, Operations **reads from it** — it doesn't build a second copy.

| Area | What it holds | Builds on |
|---|---|---|
| **Maintenance** | Requests from the Slack form, status, notes, who's on it | New. Intake stays the Slack form |
| **Transportation** | What's happening with vehicles: inspections, findings, damage, bookings | Fleet (inspections) + vehicle bookings — already built |
| **Equipment** | Same idea as vehicles: what's out, what's damaged, what's due back | Equipment hire + gear register — already built |
| **Buildings & spaces** | Repairs and renovation projects; who is using which space when | Space bookings + venues — already built. Projects are new |
| **Hospitality** | Rooms, who's in them, arrival/departure, room inspections, guest speakers | New |
| **Visiting teams** | Every team coming to the base: dates, travel, size, purpose, needs | New (feeds Hospitality + Transportation) |
| **Events** | The operations side of an event: setup, rooms, transport, needs | Existing Events module — adds a logistics view |
| **Innovations** | Ideas and requests, what happened to each and when | New |

## The one shared idea: an "item"

Every area produces **items** — something that needs someone's attention. A maintenance request is an item. Damage found on a vehicle is an item. A room that needs inspecting before a team arrives is an item. A task from the meeting is an item.

Each item has: area · title · where · status · who's on it (optional) · deadline (optional) · where it came from (Slack, Fleet, meeting, Hub) · a running log of updates and notes.

Statuses, in plain words:

- **New** — nobody has looked yet
- **Seen** — inspected / acknowledged
- **In progress**
- **Needs more time** — with a note saying why (and optionally a new date)
- **Done**
- **Won't do** — with a note

Because every area speaks "items", the morning message, weekly summary and meeting all work the same way for all eight areas — we build them once.

## Maintenance (first, because the data is already flowing)

Today: the Slack Workflow posts each request into `#maintenance-request-submissions` (issue · location · name), and someone forwards it to the maintenance team by hand.

Plan:

- The Hub's Slack bot listens in that channel and turns each post into an item (issue, location, who asked, when). No change for the person submitting.
- Morning message to the maintenance team: *new since yesterday*, *still open*, *gone quiet* (no update for N days).
- Anyone on the team can tap *Done / Seen / Needs more time / Add a note* in Slack or on the Hub.
- **The person who asked hears back** when it's marked done or needs more time. (In `#maintenance-requests` people are already asking "any update on my water pressure?" — this answers them without anyone having to.)
- Repeat locations show up: "A6 — 3 requests this month" (hot water, toilet, power) so it can become a Buildings project instead of three patch-ups.

### Changed 26 Nov 2026 (Gideon): the Hub owns the form (migration 442)

The Slack Workflow is replaced. Slack stays the front door; the Hub owns the button, the form and every reply.

- A pinned **New maintenance request** button (posted by the Hub bot) opens, **every time**, the guidelines and rules on their own screen (Mache's text), with "I agree" under the last rule. Only after that does the form open: what's wrong, where, how urgent (Urgent / This week / When you can) and up to 3 photos.
- **Outside the crew's hours** (Mon–Thu 08:00–16:00, Fri 08:00–15:00, from Mache's base orientation; evenings and weekends included) the form and the confirmation show the working-hours message, saying it will be handled later today, tomorrow or on Monday.
- The person gets a confirmation straight away, then a message at In progress and Finished.
- The post in `#maintenance-request-submissions` is simpler: what's wrong → where and urgency → who asked and when, with status buttons. Its thread holds the photos and a **plain-text copy for WhatsApp** — the crew aren't on Slack.
- Maintenance uses **three statuses**: Not started (new/seen), In progress (in_progress/more_time), Finished (done). Won't do stays on the Hub.
- **07:00 Mon–Fri follow-up** in `#maintenance-followup` (private channel; Gideon, HE Steyn, Dylan RDJ, Michelle Strydom): active requests with their age, a status dropdown on each, what finished since yesterday, and the crew's WhatsApp list in the thread. It replaces Maintenance's area morning message. The people listed in settings (plus the operations team) can change statuses.
- **Monthly report** in the Hub only (Operations → Maintenance → Monthly report), for the operations meeting.
- Rules, the crew's hours, the message and who can set statuses are all in Operations → Slack settings. The rules start from Mache's base orientation document.

Go-live: apply 438–443 in order (415–419 are already on the live database under their old numbers, and 438–442 are safe to run on top of them); give the Hub bot `files:read` and `files:write`; add it to `#maintenance-followup`; set the channels and people in settings; post and pin the button; then unpublish the old Slack workflow.

### Changed 30 Nov 2026 (Gideon): request flow v2 (migration 463)

Built to make the button easier than typing in the channel, and to stop duplicates.

- **Rules only when needed:** on their own screen with "I agree", for anyone who hasn't used the button for 10+ days (first-timers included), and for everyone once after the rules change. The 10 days is a setting.
- **The form:** what's wrong, **where from a list** (grouped, editable in Slack settings; "Somewhere else" with a box), urgency, photos. The list is a simple one for now and moves to the rooms register (Buildings & spaces) later.
- **Duplicate check:** if anything was logged for the same place in the last 10 days, "Has this problem already been reported?" lists those requests with date and status, then **Cancel request** or **Submit new request**. Nothing else (no "follow"). Same place only; "Room A7", "a7" and "A 7" count as one.
- **Four statuses:** Submitted → **Noted** (sent to the crew's WhatsApp; set with **✓ Sent to WhatsApp** under the copy in the thread) → In progress → Finished. Same database values as before (new / seen / in_progress / done).
- **The person who asked:** no message at Noted, but their confirmation message is edited in place to show the current status. New messages at In progress and Finished, as before.
- **General messages:** `#maintenance-requests` stays open; the Hub never reads it.
- **Monthly rules post:** first Monday of the month at 12:00 SAST (after the Monday staff meeting), no @channel. Can be turned off in settings.

### Changed 1 Dec 2026 (Gideon): the Hub rates urgency (migration 463)

- People no longer choose how urgent it is. Four levels, each with what to expect: **Urgent** (next 1–2 days), **ASAP** (2–4 days), **This week** (5 days), **When you can** (as soon as the crew has availability), shown after sending and in the confirmation with Gideon's note that the timeline is an estimate.
- **Fixed rules first** (from Gideon rating real requests; the general rules only are in `src/lib/operations/maintenance-urgency.ts`). **No rule fits:** Claude (Haiku) rates it with a one-line reason, looking only at the problem and place, only when `MAINT_AI_RATING_ENABLED=1`; otherwise **This week**.
- **The Maintenance lead can change any rating with one tap** on the post; logged with who changed it, and the requester's confirmation updates.

## Transportation and equipment

- Fleet inspections done today → tomorrow's morning message carries a short report per vehicle: what was found, any damage, what's now out of action.
- Damage or a failed check point becomes an item, so it's tracked until fixed.
- The ops team sees vehicle status without opening Fleet: in use, out of action, inspection due.
- Equipment works the same off the gear register and hire bookings.

(Fleet's rules don't change for this — Operations only reads what Fleet records.)

## Hospitality and visiting teams

These two share data, so they're built together.

- **Rooms register** — every room/bed, with type and capacity.
- **Stays** — who is in which room from when to when (school, team member, guest speaker, guest).
- **Visiting team** — name, sending organisation, contact person, number of people, purpose, arrival and departure dates, flights/travel, dietary and other needs, who's hosting them. Creating a team can raise the items that follow from it: rooms to allocate, airport pickup (→ vehicle booking), room inspection the day before arrival.
- **Room inspections** — a short checklist before arrival and after departure; problems found become maintenance items.
- Morning message: arrivals and departures today and this week, rooms still to inspect, teams with unanswered needs.

## Buildings & spaces

- Space bookings already exist — this tab shows the week at a glance: who is using what, when.
- **Projects** for repairs and renovations: what, where, budget (optional), stages, status, log. Bigger than a maintenance request.

### Built 1 Dec 2026 (Gideon, 30 Nov): the base map (migration 464)

- **Rooms register:** `ops_buildings` (A–I) and `ops_rooms` (bedrooms, kitchens, laundries, classrooms, gates, and a "whole block" row per building), with `aliases` for the ways people write them. `ops_items.room_id` puts a request or note in a room; `location` keeps what was typed. Operations team only (RLS); the Slack form reads it with the service role.
- **The rooms come in once, by hand,** from the Housing Mastersheet (an SQL file kept out of the repo, which is public). Never key numbers or who is in a room.
- **The map** (`/operations/buildings`): each room with how many things are open there, coloured by the most urgent; filters for open, urgent and one building; open requests with no room listed under Somewhere else, with "Match to rooms" for older ones (clear matches only: `matchRoom` in `rooms.ts`).
- **A room's page:** about the room, Open now, and Done (everything ever finished there). The team adds "something needs fixing" from here: a Hub maintenance item in that room, rated for urgency like a Slack request.
- **Statuses** stay the maintenance ones (Submitted, Noted, In progress, Finished). Finished leaves the map, never the room's page.
- **The buildings report** (`/operations/buildings/report`): a month or any dates, the whole base or one building; finished by building and room, came in, still open, days to finish, rooms that came up most. "Print or PDF" opens `/print/operations/buildings` without the Hub's menus.
- **Next:** the Slack form's location list (463) moves onto `ops_rooms` and writes `room_id` (the maintenance session's part). A screen for the team to add and edit rooms.

### Built 1 Dec 2026 (Gideon): who lives where, and room messages (migration 465)

- **Who lives in a room:** `ops_room_people` (resident, or kitchen parent on a kitchen), linked to a Hub account where there is one, with moving-in and leaving dates. Personal information: the operations team and **Hospitality** (`operations.hospitality`, unscoped; `is_ops_hospitality()`) only. Never in the repo.
- **Both lists for now:** the Housing Mastersheet stays in use until the Hub is the only list. "Update from Mastersheet" takes the room tab as CSV, shows what changes, then saves. **The Mastersheet wins** where they disagree; people added only in the Hub stay and are listed. Later: a daily automatic read, once Jack approves a Google account for the Hub (a new connection and secret).
- **In charge:** one Hospitality person over all the base buildings (`ops_settings.hospitality_lead_user_id`, admins set it); a shared space can have its own (`ops_rooms.in_charge_user_id`). One person per block may come later.
- **Room messages:** written fresh each time, sent only on a tap, one Slack message per person from the Hub. A kitchen's message goes to its kitchen parents and everyone whose room eats there. People Slack can't reach are listed, and their visiting team's host and the person in charge are told. Kept in `ops_room_messages` / `_recipients`.

### Built 4 Dec 2026 (Gideon): room notes and photos (migration 466)

- **Notes log:** `ops_room_notes`, one dated note per row, written by the operations team or Hospitality as themselves, never edited (admins can remove one).
- **Photos:** `ops_photos` in the private `ops-photos` bucket at `<photo id>.<ext>`, no storage policies (as visa documents): the row is read or written as the user, then `src/lib/operations/photos.ts` uploads, signs a 5-minute link or removes the file with the service role. The type comes from the file's first bytes (JPEG, PNG, WebP, HEIC), up to 10 MB.
- **Uploads** on a room's page; **request photos** (from the Slack form) are copied onto the request by the intake (`storeRequestPhoto`, the maintenance session's part) and show on whichever room the request is in.

## Events

The existing Events module stays the home of an event. Operations adds the logistics view: setup and pack-down items, rooms, transport, equipment, linked to the event.

## Innovations

A simple log: anyone submits an idea or request → it's discussed at the meeting → approved / parked / in progress / done, with the date of each step. The point is the history: what was suggested, when, and what came of it.

## Weekly summary and the meeting

- Sent to the ops channel at close of work the day before the meeting (Tuesday 17:00), so everyone can read it first. Also visible any time at `/operations/week`.
- Per area: **Done this week · New this week · Still open · Needs a decision**.
- During the meeting someone opens the meeting page and walks it. For each thing: assign a person + deadline, or note a decision. That becomes an item with an owner.
- After the meeting: a short recap goes to the ops channel.

## Personal reminders

Only for items with an owner and a deadline (i.e. things actually handed to someone):

- A Slack DM when it's given to you.
- Included in your morning message while it's open.
- A nudge the day before the deadline, and once on the day.
- If it passes the deadline: one gentle message to *you*, and it shows as "past its date" in the weekly summary for the meeting to talk about. No escalation to anyone else.

## Operations is a department

Jack is building **Departments & Services** (`feat/departments-services`, migrations 318–321). There, a *department* is a staff ministry with its own home (`/departments/<slug>`: overview, people, OKRs, rocks, budget), and a *service* is a tool the departments own and others use (spaces, vehicles, gear hire…).

Operations is a **department**: the existing staff ministry `operations` (backbone). In Jack's seed it already owns the **spaces**, **vehicles** and **gear hire** services, which line up with Buildings & spaces, Transportation and Equipment here.

So:

- **The team is the department.** Anyone on the Operations department's roster (Ministries → Operations) can use Operations and can be given tasks. No separate role to hand out. An `operations.team` permission exists only for a helper from outside the department. Admins can open it but aren't in the "given to" list just for being admins.
- **When Departments & Services lands**, the Operations department home gets a link (or tab) into `/operations`, and Operations moves under Departments in the menu instead of being its own top-level entry. Until then it sits in the sidebar on its own.
- What the department *owns as services* (spaces, vehicles, gear hire) stays in those services. The Operations areas only read from them.

## Every area has a guide and a handover (rule, Gideon 24 Nov 2026)

People move between roles. The know-how of an area must not live only in someone's head, so **no area is finished until it has both of these**:

**1. A how-to guide.** Anyone can open it and understand the area. It has two parts:

- **How we do it** — written and kept up to date by the team, in the Hub (no code change needed). What the area is for, the roles and what each is responsible for, the steps, what's expected and by when, who to talk to in other departments, and the know-how ("the Potch rooms need keys from…", "kitchen parents need a week's notice"). Every edit is kept, with who and when.
- **How the Hub does it** — written by whoever builds the feature and updated with every change, like the Fleet Guide: what each screen and button does, what the morning message means, what gets sent and when.

**2. Onboarding and handover.** One process with two uses:

- **Joining** — a new member of the team, or someone helping for a season. A short path per role: read these parts of the guide, get added to the roster and Slack channels, meet these people, shadow one (e.g. co-host a team), do one with support, then the lead signs it off.
- **Taking over** — someone hands a role to someone else. The person leaving writes a handover note on each open thing (each team, each open item: where it stands, what was promised, who to call), the two overlap for an agreed time, and on the handover date everything open moves to the new person in one step. The person leaving can still read it for a while, and the guide's "who does this" is updated.

Like everything here, it's not for checking up on anyone: only the person and their lead see their onboarding.

**Where it lives (built 25 Nov 2026, migration 441).** Operations → any area → **Guide** (`/operations/guide?area=…`). *How we do it* is pages the area's lead writes in the Hub (plain text: `##` heading, `-` list, `1.` numbered, links pasted as they are), each save kept as an earlier version, plus *Resources* (a link per form, template or doc, with when and why it's used). *How the Hub does it* is `src/lib/operations/content/guide-hub.json`: **every change to an Operations area updates it and adds a dated line to its What's new**, the same rule as the Fleet Guide. Lead roles so far: `operations.maintenance.lead`, `operations.hospitality.lead`, `operations.visiting_teams.lead`; others are added with their area. Onboarding and handover come next, on top of the guide.

**Each area has a lead role.** Who leads an area is a role given on the Hub, not a name written into the code: the lead edits the guide, approves anything the Hub sends on the area's behalf, and runs handovers. When someone steps out and someone else steps in, the role moves and the area follows it. (First: *Visiting teams lead*, Mache and Michelle.)

## Who sees what

- The Operations department (members and leaders), operations.team helpers, and admins see everything in Operations.
- Someone given a task who isn't in the department sees and updates just that task.
- Anyone at the base can submit a maintenance request (Slack form); they get told when it moves.

## Order we'd build it

Each step is a pull request that works on its own.

1. **Foundation + Maintenance** — Operations module, items + updates, Slack intake from the request channel, morning maintenance message with buttons, requester gets told when it's done.
2. **Weekly summary + meeting + personal reminders** — the meeting page, assigning, reminders.
3. **Transportation + equipment** — read from Fleet and the gear register into items and the morning message. (Needs Fleet live first.)
4. **Hospitality + visiting teams** — rooms, stays, teams, room inspections.
5. **Buildings & spaces + events** — projects, space week view, event logistics.
6. **Innovations.**

Steps 1–2 alone give you the morning message, the weekly summary and the meeting flow, for maintenance.

Alongside these: **Guide + onboarding/handover**, built once for all areas (see the rule above). Maintenance gets its guide as soon as it lands; every later area ships with its own.

## Decided (Gideon, 23 Nov 2026)

- Morning messages: one shared message per area in its Slack channel, plus a short DM to each person with only what's been given to them.
- Maintenance requests keep coming in through the existing Slack form.
- The operations meeting is **Wednesday 10:00**. The weekly summary goes to the team at close of work the day before — **Tuesday 17:00** — covering Wednesday to Tuesday.
- Build first: steps 1–2 (Maintenance + weekly summary, meeting and reminders).

## Questions still open

- Who is on the operations team, and who on maintenance / hospitality / buildings?
- Is a repair "Maintenance" or "Buildings" — where's the line? (Proposed: one-off fix = maintenance; planned work with stages or a budget = buildings project.)
- The existing Teams page is a placeholder for *ministry* team rosters. Visiting teams goes under Operations so the two don't collide — OK?
