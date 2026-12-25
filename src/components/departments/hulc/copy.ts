/**
 * Every user-facing English string for HULC Follow-up, in one place for translation later.
 * Error sentences live in errors.ts (they're picked by code).
 *
 * Plain and short: "a friend talking to a friend", not hip. Wording follows the approved
 * mockups (views-a / views-b), with Jack's changes: guardian fields for under-18s, the inbox
 * open to core team, no cap on captains, no Google button, placeholder WhatsApp wording and
 * no Instagram. Labels are keyed by the contract's enums (@/lib/hulc/contract).
 */
import type {
  HulcCaptureSource,
  HulcContactLogBody,
  HulcCountKind,
  HulcGapKind,
  HulcGapReason,
  HulcGuardianRelationship,
  HulcResponse,
  HulcRole,
  HulcSideState,
  HulcStage,
} from "@/lib/hulc/contract";
import type { HulcTab } from "./roles";
import type { InviteRole } from "./view-models";

/** Marks wording that is a stand-in until Jack signs off the real text. Search for it before launch. */
export const PLACEHOLDER = "PLACEHOLDER" as const;

export const STAGE_LABEL: Record<HulcStage, string> = {
  new: "New",
  assigned: "Assigned",
  contacted: "Contacted",
  met_up: "Met up",
  connected: "Connected",
  rooted: "Rooted",
};

/** First person, for the public card. */
export const TONIGHT_LABEL: Record<HulcResponse, string> = {
  gave_life: "Gave my life to Jesus for the first time",
  recommitted: "Recommitted my life",
  healed: "Was healed or God touched me",
  wants_to_join: "Want to join the society or a small group",
  need_prayer: "Need prayer",
  just_visiting: "Just visiting",
};

/** "They" wording, for hosts adding a guest and for leaders reading a person. */
export const TONIGHT_LABEL_THEY: Record<HulcResponse, string> = {
  gave_life: "Gave their life to Jesus",
  recommitted: "Recommitted their life",
  healed: "Were healed",
  wants_to_join: "Want to join",
  need_prayer: "Need prayer",
  just_visiting: "Just visiting",
};

export const COUNTER_LABEL: Record<HulcCountKind, string> = {
  in_room: "In the room",
  gave_life: "Gave their life",
  recommitted: "Recommitted",
  healed: "Healed",
  need_prayer: "Need prayer",
};

/** "1 person who … isn’t added yet." / "3 people who … aren’t added yet." */
const GAP_WHO: Record<HulcGapKind, { one: string; many: string }> = {
  gave_life: { one: "gave their life", many: "gave their life" },
  recommitted: { one: "recommitted", many: "recommitted" },
  healed: { one: "was healed", many: "were healed" },
  need_prayer: { one: "needs prayer", many: "need prayer" },
};

export const GAP_REASON_LABEL: Record<HulcGapReason, string> = {
  left_before_details: "They left before I could get their details",
  declined_number: "They didn’t want to share a number",
  counted_by_mistake: "I counted by mistake. Lower the count",
};

export const RELATIONSHIP_LABEL: Record<HulcGuardianRelationship, string> = {
  parent: "Parent",
  guardian: "Guardian",
  other: "Other",
};

export const ROLE_LABEL: Record<HulcRole, string> = {
  national_admin: "National admin",
  captain: "Captain",
  core_team: "Core team",
  host: "Host",
  follow_up_helper: "Follow-up helper",
  member: "Member",
};

export const ROLE_HINT: Record<InviteRole, string> = {
  host: "One night. Access ends 7 days after.",
  core_team: "Follows up people at one campus.",
  follow_up_helper: "A church contact who helps follow up.",
};

export const TAB_LABEL: Record<HulcTab, string> = {
  school: "School",
  finance: "Finance",
  prayer: "Prayer",
  hulc: "HULC",
  me: "Me",
};

export const COMMON = {
  loading: "Loading…",
  retry: "Try again",
  close: "Close",
  cancel: "Cancel",
  back: "Back",
  optional: "optional",
  yes: "Yes",
  no: "No",
  done: "Done",
  errorSummaryTitle: (n: number) => (n === 1 ? "Fix 1 thing, then send" : `Fix ${n} things, then send`),
  errorSummaryBody: "Everything you typed is still here.",
  countryCode: "+27",
  countryButton: "South Africa +27",
  captainOnly: "Captain only",
  under18: "Under 18",
  optedOut: "Opted out",
  noNumber: "No contact",
  you: "You",
  /** Next to a row whose confirm / attach answered 404 (gone, or outside the viewer's scope: Data r10). */
  noLongerAvailable: "Not found, or it’s not in your area.",
};

export const CONNECT = {
  /** Header from GET /api/hulc/connect?token=: "HULC · <campus>". */
  eyebrow: (campusName?: string | null) => (campusName ? `HULC · ${campusName}` : "HULC"),
  /** The night's name ("Jesus Night") when the card is for a night; else the plain welcome. */
  title: (nightName?: string | null) => nightName || "Welcome.",
  /** Under the title on a night card: "Thu 4 Dec · 19:00". */
  lede: "Takes about a minute. Someone from HULC will WhatsApp you within 2 days.",
  firstName: "First name",
  surname: "Surname",
  whatsapp: "WhatsApp number",
  whatsappHint: "Not a South African number? Start with + and the country code. We only use it to message you about HULC.",
  tonightTitle: "Tonight I…",
  tonightHint: "Pick any.",
  prayerLabel: "What can we pray for?",
  prayerHint: "Only your follow-up person and your captain can read this.",
  adultQuestion: "Are you 18 or older?",
  consent:
    "I consent to Fire & Fragrance South Africa (HULC) contacting me on WhatsApp to follow up and storing my details securely in the FFSA contact system for ministry follow-up. My answers stay private, and I can withdraw consent or ask for my details to be deleted at any time.",
  consentDraftNote: "",
  send: "Send",
  sendUnder18: "Send my name",
  sending: "Sending…",
  under18Banner:
    "We keep things short for under 18s. We’ll only keep your name and school. We won’t ask about tonight or take your number. A leader will say hello at the next night.",
  school: "School or campus",
  guardianTitle: "Parent or guardian",
  guardianHint: "Optional. If you add one, give their name and WhatsApp number. Only a captain sees this.",
  guardianName: "Parent or guardian’s name",
  guardianWhatsapp: "Parent or guardian’s WhatsApp number",
  guardianRelationship: "They are my…",
  /** Optional tick, never required. */
  guardianAware: "My parent or legal guardian knows I am sharing their name and number with Fire & Fragrance South Africa (HULC) so a leader can contact them about follow-up.",
  guardianAwareDraftNote: "",
  honeypot: "Leave this empty",
  /** Above the Cloudflare Turnstile widget. */
  check: "Quick check that you’re a person",
};

export const SENT = {
  eyebrow: "Sent",
  title: (firstName?: string | null) => (firstName ? `Thank you, ${firstName}.` : "Thank you."),
  body: "Someone from HULC will WhatsApp you within 2 days.",
  bodyUnder18: "A leader will say hello at the next night.",
  saveHubTitle: "Save The Hub",
  saveHubBody: "See what’s on and stay in touch with your group. No account needed.",
  saveHub: "Add to home screen",
  thisWeek: "This week",
  /**
   * The one closed state: every card_closed, any link that isn't a card, and a deployment with
   * no Turnstile site key (the card can't be sent, so it isn't shown).
   */
  closedTitle: "This card isn’t open right now",
  closedBody: "The night may have ended, or the code was replaced. Ask someone on the team for tonight’s QR code.",
  /** The card went into the phone's outbox (no signal). No exclamation marks. */
  queuedEyebrow: "Saved",
  queuedTitle: (firstName?: string | null) => (firstName ? `Thanks, ${firstName}.` : "Thanks."),
  queuedBody: "Saved on this phone. It sends when you have signal. Keep this page open if you can.",
  /** A queued card the server then refused for good (or that waited too long). */
  queuedFailedTitle: "That didn’t send",
  queuedFailedBody: "Please fill in the card again.",
  queuedFailedAgain: "Fill in the card again",
};

export const HOST = {
  eyebrow: (nightLabel: string) => `Host · ${nightLabel}`,
  title: "Tonight",
  allSaved: "All saved",
  waiting: (n: number) => `${n} waiting to send`,
  offlineBanner: (n: number) =>
    `No signal. ${n} waiting to send. Your counts and guests are saved on this phone. Each counter’s taps send as one change when signal returns.`,
  failedBanner: (n: number) =>
    n === 1 ? "1 change couldn’t be saved. Check the numbers and tap again." : `${n} changes couldn’t be saved. Check the numbers and tap again.`,
  /** The list of changes the server refused (or that waited too long), every night. */
  failuresTitle: "Not saved",
  failureGuest: "A guest",
  failureCounter: (label: string, delta: number) => `${label} ${delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`}`,
  failureOtherNight: "Another night",
  dismiss: "Dismiss",
  dismissLabel: (what: string) => `Dismiss: ${what}`,
  minus: (label: string) => `One less ${label}`,
  plus: (label: string) => `One more ${label}`,
  addGuest: "+ Add a guest",
  finish: "Finish the night",
  closedBanner: "This night is closed. The counts can’t change now.",
  addedTitle: "Added tonight",
  addedTotal: "People added",
  addedCard: "Scanned the card",
  addedHost: "Added by a host",
  guestsTitle: "Added tonight",
  guestsEmpty: "Nobody added yet. Cards and guests show up here.",
  guestsNote: "First names only, as they come back.",
  // The night's QR code (GET / POST nights/:id/connect-link)
  showQr: "Show QR code",
  hideQr: "Hide QR code",
  qrTitle: "Scan to connect",
  qrAlt: "QR code for tonight’s connect card",
  qrNone: "There’s no QR code for this night yet.",
  getLink: "Get a QR code",
  gettingLink: "Getting it…",
  rotate: "Make a new link",
  rotateTitle: "Make a new link?",
  rotateBody: "The old QR code stops working straight away, including any printed copies.",
  rotateConfirm: "Yes, make a new one",
  rotated: "New QR code ready.",
  // Held answers (captains): out-of-scope guests whose answers are waiting
  heldTitle: "Answers waiting to be added",
  heldBody: "These guests are already known to HULC somewhere else. Their answers wait here until you add them, with a reason.",
  heldEmpty: "Nothing waiting.",
  heldApplied: "Added",
  heldShowPrayer: "Show prayer need",
  heldHidePrayer: "Hide prayer need",
  heldAttach: "Add their answers",
  heldAttachTitle: (name: string) => `Add ${name}’s answers`,
  heldAttachBody: "Their answers go onto their record. Your reason goes in their story.",
  heldReason: "Why?",
  heldAttaching: "Adding…",
  heldAttached: "Answers added.",
  heldGoToInbox: "Open the inbox",
};

/** How a person came in (HulcCaptureSource). */
export const SOURCE_LABEL: Record<HulcCaptureSource, string> = {
  connect_card: "Scanned the card",
  host_added: "Added by a host",
  after_the_night: "Added after the night",
};

export const GUEST = {
  eyebrow: "Host",
  title: "Add a guest",
  lede: "For someone 18 or older who didn’t scan. Someone younger can scan the QR code.",
  firstName: "Their first name",
  surname: "Their surname",
  whatsapp: "Their WhatsApp number",
  email: "Their email",
  tonightTitle: "Tonight they…",
  /** PLACEHOLDER: provisional until POPIA sign-off (the consent text is read to them). */
  consent: "They agreed we can contact them",
  consentDraftNote: "",
  noContact: "They’d rather not share a number",
  noContactBanner: "No number? That’s fine. They count toward tonight’s numbers, and you can add a number later.",
  save: (firstName: string) => (firstName ? `Add ${firstName}` : "Add guest"),
  saving: "Saving…",
  /** One neutral saved state: the server answers the same whether HULC knew them or not. */
  savedTitle: (name: string) => (name ? `${name} saved` : "Saved"),
  savedBody: "Thanks. The team takes it from here.",
  savedNoContact: "They count toward tonight. Without a number they won’t go to the inbox.",
  queuedTitle: (name: string) => (name ? `${name} saved on this phone` : "Saved on this phone"),
  queuedBody: "No signal right now. They send by themselves when signal returns.",
  addAnother: "+ Add another",
  backToNight: "Back to the counter",
};

export const CLOSE = {
  eyebrow: "Close the night",
  title: "Tonight’s people",
  lede: "We compare what you counted with the people added. Every gap needs adding or explaining before you can close.",
  counted: "counted",
  added: "added",
  explainedCount: "explained",
  donePill: "Done",
  explainedPill: "Explained",
  missingPill: (n: number) => `${n} missing`,
  gapTitle: (kind: HulcGapKind, n: number) =>
    n === 1 ? `1 person who ${GAP_WHO[kind].one} isn’t added yet.` : `${n} people who ${GAP_WHO[kind].many} aren’t added yet.`,
  gapBody: "Add them now, or tell us why there are no details.",
  addNow: "Add them now",
  leftNoDetails: "No details",
  reasonTitle: "Why isn’t this person added?",
  reasonTitleMany: "Why aren’t these people added?",
  reasonBody: "We keep your count and note the reason. Your captain can see it.",
  howMany: (missing: number) => `How many? (up to ${missing})`,
  fewer: "One fewer",
  more: "One more",
  reasonNote: "Anything else?",
  reasonSave: "Save reason",
  saving: "Saving…",
  closeNight: "Close night",
  closing: "Closing…",
  resolveFirst: (n: number) => (n === 1 ? "Add or explain 1 gap to close." : `Add or explain ${n} gaps to close.`),
  stillSending: (n: number) =>
    n === 1 ? "1 change is still waiting to send. Close the night once it has sent." : `${n} changes are still waiting to send. Close the night once they’ve sent.`,
  ready: "Everything matches.",
  back: "Back to the counter",
  closedTitle: "Night closed",
  /** Captains / admins (peopleAdded): no "Thanks for hosting", they may not have hosted. */
  closedBody: (peopleAdded: number) => `${peopleAdded === 1 ? "1 person is" : `${peopleAdded} people are`} in follow-up.`,
  closedBodyHost: (capturesAdded?: number) =>
    capturesAdded === undefined
      ? "Thanks for hosting."
      : `Thanks for hosting. ${capturesAdded === 1 ? "1 number was" : `${capturesAdded} numbers were`} added.`,
  summaryAdded: "Added",
  summaryNumbers: "Numbers added",
  summaryWithOwner: "With an owner",
  summaryWaiting: "Waiting for an owner",
};

export const CORE = {
  eyebrow: "Follow-up",
  title: "Your people",
  hello: (name: string) => `Hi ${name}`,
  noNextStep: "No next step yet",
  due: (when: string) => `Due ${when}`,
  overdue: "Overdue",
  overdue48h: "Over 48h · Not contacted",
  whatsappQuick: "WhatsApp",
  today: "Today",
  active: "Active",
  activeOf: (n: number, cap: number) => `${n}/${cap}`,
  dueNow: "Due now",
  thisWeek: "This week",
  capacityTitle: (n: number, cap: number) => `Active people: ${n} of ${cap}`,
  capacityBody: (left: number, cap: number) =>
    left <= 0
      ? "You’re full. Your captain won’t assign anyone new for now."
      : `You can look after up to ${cap} people at a time, so nobody gets a rushed message.`,
  addPerson: "+ Add a person",
  emptyTitle: "Nothing waiting for you.",
  emptyBody: "When your captain gives you someone, they show up here and we’ll let you know.",
  errorLastSaved: (when: string) => `Last saved on this phone · ${when}`,
};

export const SIDE_STATE_LABEL: Record<HulcSideState, string> = {
  meetup_needed: "Needs a meet-up",
  unreachable: "Can’t reach them",
  not_now: "Not now",
  moved: "Moved away",
  already_rooted: "Already in a church",
  opted_out: "Asked us to stop",
};

export const CHANNEL_LABEL: Record<HulcContactLogBody["channel"], string> = {
  whatsapp: "WhatsApp",
  call: "Call",
  sms: "SMS",
  in_person: "In person",
  other: "Other",
};

/** hulc_timeline kinds (migration 481's CHECK). Anything else gets a plain "Updated". */
export const TIMELINE_LABEL: Record<string, string> = {
  captured: "Came to a night",
  stage_changed: "Stage changed",
  side_state_changed: "Status changed",
  owner_changed: "Owner changed",
  next_step_changed: "Next step changed",
  contact_logged: "Contact logged",
  opt_out_reversed: "Opt-out reversed",
  reconnect_requested: "Asked to be contacted again",
  reconnect_confirmed: "Reconnect confirmed",
  out_of_scope_capture: "Came to a night on another campus",
  held_answers_attached: "Answers from another night added",
};

export const PERSON = {
  eyebrow: "Follow-up",
  stage: "Stage",
  stageOf: (n: number, total: number, label: string) => `Stage ${n} of ${total} · ${label}`,
  whatsapp: "WhatsApp",
  whatsappOff: "WhatsApp is turned off",
  logContact: "Log contact",
  more: "Change stage",
  nextStep: "Next step",
  nextStepEmpty: "No next step yet.",
  editNextStep: "Change next step",
  addNextStep: "Add a next step",
  number: "WhatsApp / Call",
  callNumber: (formatted: string) => `Call ${formatted}`,
  email: "Email",
  prayerTitle: "Prayer need",
  prayerReveal: "Tap to show. This view is logged.",
  prayerHide: "Hide",
  story: "Their story",
  storyEmpty: "Nothing logged yet.",
  storyUpdated: "Updated",
  tonight: "Tonight they…",
  school: "School or campus",
  privacy: "Only you, your captain and FFSA admins can see this. Every view is logged.",
  optedOutBanner:
    "Do not contact. They asked us to stop. No messages, reminders or lists include them. We keep only what we need to remember not to contact them.",
  noContactBanner: "No number yet.",
  inboxOnly: "Their number and story show once they’re yours. Take them from the inbox.",
  under18Banner:
    "Kept to the minimum. No answers from the night are saved, and there is no phone number for them. Only the captain sees this record.",
  under18Hidden: "This person is under 18. Only a captain can see them.",
  guardian: "Parent or guardian",
  whatsappSheetTitle: (name: string) => `First message to ${name}`,
  whatsappSheetBody: "WhatsApp opens with a message ready. Change it if you like, then tap send there.",
  placeholderLabel: "Suggested first message",
  openWhatsapp: "Open WhatsApp",
  didYouTitle: (name: string) => `Did you message ${name}?`,
  didYouBody: "We’ll move them to Contacted and note the time.",
  didYouYes: "Yes, I sent it",
  didYouNo: "Not yet",
  // Sheets
  save: "Save",
  saving: "Saving…",
  saved: "Saved.",
  stageTitle: (name: string) => `Where is ${name} at?`,
  sideStateTitle: "Anything else?",
  sideStateKeep: "Leave as it is",
  sideStateClear: "Nothing else",
  nextStepTitle: "Next step",
  nextStepLabel: "What’s next?",
  nextStepWhen: "When",
  nextStepClear: "Remove next step",
  logTitle: (name: string) => `How were you in touch with ${name}?`,
  logChannel: "How",
  logNote: "Note",
  logMarkContacted: "Move them to Contacted",
  reverse: "Undo opt-out",
  reverseTitle: (name: string) => `Undo ${name}’s opt-out`,
  reverseBody: "Only do this if they asked to hear from us again. Your reason goes in their story.",
  reverseReason: "Why?",
  campus: "Campus",
  owner: "Following up",
  ownerNone: "Nobody yet",
  /** Shown when there is an owner the viewer may not name (no 'full' access). */
  ownerSomeone: "Someone on the team",
  /** Timeline: who did it, when the server names them. */
  by: (name: string) => `by ${name}`,
  ownerChange: (from: string | null, to: string | null) =>
    from && to ? `${from} → ${to}` : to ? `to ${to}` : from ? `from ${from}` : "",
  unassign: "Unassign",
  unassignTitle: (name: string) => `Send ${name} back to the inbox?`,
  unassignBody: "They go back to the campus inbox so someone else can follow them up.",
  unassignConfirm: "Yes, unassign",
  unassigning: "Unassigning…",
  unassigned: "Back in the inbox.",
};

/**
 * The first WhatsApp message is built by Backend (PersonDetail.whatsappLink), with
 * PLACEHOLDER opening text until Jack approves the real wording. The screen shows
 * PERSON.placeholderLabel beside the button while `status` is PLACEHOLDER.
 */
export const WHATSAPP_FIRST_MESSAGE = {
  status: PLACEHOLDER,
};

export const INBOX = {
  eyebrow: (campusName: string) => `Follow-up inbox · ${campusName}`,
  eyebrowPlain: "Follow-up inbox",
  title: "Needs an owner",
  waiting: "Waiting",
  over24h: "Over 24 hours",
  over48h: "Over 48h",
  over48hTile: "Over 48 hours",
  whatsappQuick: "WhatsApp",
  suggested: "Suggested",
  assign: (name: string) => `Assign ${name}`,
  take: (firstName: string) => `Take ${firstName}`,
  choose: "Choose",
  waited: (hours: number) => (hours < 1 ? "Just now" : hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`),
  under18Note: "Under 18. Only a captain can follow up.",
  assignedBanner: (person: string, owner: string) => `${person} is now ${owner}’s.`,
  takenBanner: (person: string) => `${person} is yours now.`,
  emptyTitle: "Everyone has a follow-up owner",
  emptyBody: "New people land here as soon as they submit a connect card.",
  pickCampusTitle: "Choose a campus",
  pickCampusBody: "Your role covers more than one campus. Choose one to see its inbox.",
  pickCampusLabel: "Campus",
  undo: "Undo",
  undoing: "Undoing…",
  undone: (person: string) => `${person} is back in the inbox.`,
  reconnectTitle: "Asked to be contacted again",
  reconnectBody:
    "They opted out before, then sent a card again. They stay opted out until a captain confirms it here, with a reason.",
  reconnectAsked: (when: string) => `Asked ${when}`,
  reconnectConfirm: "Confirm",
  reconnectConfirmTitle: (name: string) => `Confirm ${name} wants to hear from us`,
  reconnectConfirmBody: "This clears their opt-out and adds the answers from their new card. Your reason goes in their story.",
  reconnectReason: "Why?",
  reconnectConfirming: "Confirming…",
  reconnectConfirmed: (name: string) => `${name} can be followed up again.`,
};

export const CHOOSER = {
  title: (name: string) => `Choose an owner for ${name}`,
  activeOf: (n: number, cap: number) => `${n} of ${cap} active`,
  active: (n: number) => `${n} active`,
  full: "Full",
  under18Note: "Under 18: only captains can be chosen.",
  empty: "Nobody to choose yet.",
};

export const HOME = {
  eyebrow: "HULC",
  title: "Follow-up",
  nightsTitle: "Your nights",
  nightsEmpty: "No nights open right now. A captain sets them up.",
  nightOpen: "Open",
  nightScheduled: "Coming up",
  nightEnded: "Needs closing",
  nothingTitle: "Nothing here for your role yet",
  nothingBody: "The inbox is for captains and core team. Hosts see their nights here.",
  team: "Team and invites",
  // Set up a night (POST nights)
  newNight: "+ Set up a night",
  newNightTitle: "Set up a night",
  newNightCampus: "Campus",
  newNightType: "Kind of night",
  newNightTypePick: "Choose one",
  /** From the night type's countsResponses flag. */
  newNightCounts: "Hosts count who gave their life, recommitted, was healed or needs prayer.",
  newNightNoCounts: "Hosts count who’s in the room. There are no response counters for this kind of night.",
  newNightWhen: "Starts",
  newNightWhenHint: "Leave empty to open it now.",
  newNightTitleLabel: "Name",
  newNightLocation: "Where",
  newNightSave: "Set up the night",
  newNightSaving: "Setting up…",
  newNightCreated: "Night set up.",
  newNightCancel: "Cancel",
  /** Under the "no access any more" line: a full reload, so the server decides again. */
  reload: "Reload",
};

export const INVITE = {
  eyebrow: "Access",
  title: "Invite someone",
  lede: "We email them a link to set up a login. No newcomer ever needs one.",
  role: "Their role",
  name: "First name",
  surname: "Surname",
  email: "Email",
  emailHint: "They must sign in with this email address.",
  campus: "Campus or town",
  night: "Which night",
  nightPick: "Choose a night",
  nightsNone: "No open or upcoming nights on this campus. Set one up first.",
  send: "Send invite",
  sending: "Sending…",
  /** POST roles: 201 a new grant ("Invite sent"); 200 already held. */
  sentTitle: "Invite sent",
  alreadyTitle: "Already has this role",
  sentRole: (name: string, role: string, campus: string) => (campus ? `${name}, ${role} at ${campus}.` : `${name}, ${role}.`),
  sentBody: "They sign in with the email address you gave. If nothing arrives, check the address with them.",
  alreadyBody: "They already have this role here.",
  /** After an invite error or a re-invite: a failed invite can leave an account that a retry to the same email reuses. */
  doubleCheck: "Double-check the email address before retrying.",
  another: "Invite someone else",
  done: "Done",
};

export const TEAM = {
  eyebrow: (campusName: string) => `Team · ${campusName}`,
  eyebrowPlain: "Team",
  title: "Who has access",
  invite: "+ Invite someone",
  empty: "Nobody has a role here yet.",
  pickCampus: "Choose a campus",
  noCampus: "Your role doesn’t let you manage a team on any campus yet.",
  /** HulcGrant.grantee is null: a neutral name. */
  someone: "Someone",
  nameNotShown: "Name not shown",
  ends: (when: string) => `Ends ${when}`,
  noEnd: "No end date",
  revoke: "Remove",
  revokeTitle: (role: string) => `Remove this ${role.toLowerCase()}?`,
  revokeBody: "They lose access straight away. You can invite them again later.",
  revokeConfirm: "Yes, remove",
  revoking: "Removing…",
  revoked: "Removed.",
  back: "Back to Follow-up",
};

export const SETUP = {
  eyebrow: "You’re invited",
  title: (name: string) => `Welcome, ${name}`,
  body: (role: string, campus: string) => `You’ve been invited as ${role} at ${campus}. Set a password to get started.`,
  email: "Email",
  password: "Choose a password",
  passwordHint: "At least 8 characters.",
  submit: "Create my login",
  submitting: "Setting up…",
  google: "Continue with Google",
  or: "or",
  mismatchTitle: "That’s a different email",
  mismatchBody: (email: string) => `This invite was sent to ${email}. Sign in with that address.`,
  expiredTitle: "This link has expired",
  expiredBody: "Ask a captain to extend your access or send a new link.",
};

/**
 * The HULC volunteer confidentiality step. Wording is signed off by Jack.
 * Shown for whatever version GET agreement just returned; the version
 * string is never hardcoded here. An empty version (required: false) means no gate, and a
 * missing version after a 403 shows AGREEMENT.unknownTitle / unknownBody (ask your captain).
 */
export const AGREEMENT_WORDING: Readonly<{ title: string; lines: readonly string[] }> = {
  title: "Keeping people’s details private",
  lines: [
    "You’ll see personal details (names, numbers, and prayer needs) of people who attended a HULC night.",
    "Use these details only for HULC follow-up. Don’t copy, export, screenshot, or share them outside HULC.",
    "Keep prayer needs and personal conversations confidential between you, your campus captain, and FFSA leadership.",
    "If someone asks to be removed or not contacted, mark them right away and stop messaging them.",
    "If you step down from HULC, delete any personal notes or chats from your device. If a device is lost or details are exposed, report it to your captain immediately.",
  ],
};

export const AGREEMENT = {
  eyebrow: "HULC",
  draftNote: "Volunteer privacy commitment",
  agree: "I agree",
  agreeing: "Saving…",
  unknownTitle: "This step isn’t ready yet",
  unknownBody: "Ask your captain. They’ll let you know when you can carry on.",
};
