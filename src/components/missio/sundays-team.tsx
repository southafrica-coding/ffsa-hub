import Link from "next/link";
import { Calendar } from "lucide-react";
import { PCO_SUNDAYS_ENABLED } from "@/lib/missio/serve-join/flags";
import content from "./content.module.css";
import { ShareJoinLink } from "./sundays-actions";
import { SundaysNotifyBoard } from "./sundays-notify-board";
import { notifyNameSources, type NotifyBoard } from "./sundays-notify-types";
import {
  formatBlockout,
  formatLastServed,
  formatPlanChip,
  formatPlanDate,
  formatServiceTimes,
  formatSyncedAt,
  groupMembersByStatus,
  joinHref,
  mailtoHref,
  memberStatusLabel,
  publicTeamKey,
  sundayStatusCopy,
  teamDisplayName,
  teamHref,
  teamPublicSubtitle,
  telHref,
  whatsappHref,
  type PcoRosterMember,
  type PcoRosterMemberStatus,
  type PcoSundayRoster,
} from "./sundays-types";
import styles from "./sundays.module.css";

/**
 * Leader-only team roster for one Sunday. Names and contact details are only
 * rendered when the server already passed a gated roster.
 */
export function MissioSundayTeam({
  roster,
  enabled = PCO_SUNDAYS_ENABLED,
  accessDenied = false,
  canViewContacts = false,
  notify,
}: {
  roster?: PcoSundayRoster | null;
  enabled?: boolean;
  accessDenied?: boolean;
  /** Set from canViewMissioContacts on the server. When false, hide phone, email and contact actions. */
  canViewContacts?: boolean;
  /** Optional preloaded notify board. Omit to fetch client-side. Pass null in tests to skip the fetch. */
  notify?: NotifyBoard | null;
}) {
  if (accessDenied) {
    return (
      <div className={`${content.page} ${styles.empty}`} data-testid="missio-sundays-team" data-status="forbidden">
        <h1 className={styles.emptyTitle}>You don’t have access</h1>
        <p className={styles.text}>This roster is for Missio leaders.</p>
        <div className={styles.heroActs}>
          <Link className={styles.btnGhost} href="/missio/sundays">
            Back to Sundays
          </Link>
        </div>
      </div>
    );
  }

  if (!enabled) {
    const copy = sundayStatusCopy("disabled");
    return (
      <div className={`${content.page} ${styles.empty}`} data-testid="missio-sundays-team" data-status="disabled">
        <EmptySlots />
        <h1 className={styles.emptyTitle}>{copy.title}</h1>
        <p className={styles.text}>{copy.body}</p>
        {copy.body2 ? <p className={styles.text}>{copy.body2}</p> : null}
      </div>
    );
  }

  if (!roster || roster.status !== "ok" || !roster.team) {
    const status = roster?.status ?? "unavailable";
    const copy = sundayStatusCopy(status);
    const isError = status === "unavailable";
    return (
      <div className={`${content.page} ${styles.empty}`} data-testid="missio-sundays-team" data-status={status}>
        {isError ? (
          <div className={styles.errorIcon} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 8v5" />
              <path d="M12 16h.01" />
            </svg>
          </div>
        ) : (
          <EmptySlots />
        )}
        <h1 className={styles.emptyTitle}>{copy.title}</h1>
        <p className={styles.text}>{copy.body}</p>
        {copy.body2 ? <p className={styles.text}>{copy.body2}</p> : null}
        <div className={styles.heroActs}>
          {isError ? (
            <Link className={styles.btn} href={roster?.team ? teamHref(roster.team.pcoTeamId, roster.plan?.id) : "/missio/sundays"}>
              Try again
            </Link>
          ) : null}
          <Link className={styles.btnGhost} href="/missio/sundays">
            Back to Sundays
          </Link>
        </div>
      </div>
    );
  }

  const team = roster.team;
  const plan = roster.plan;
  const heading = teamDisplayName(team);
  const when = formatPlanDate(plan);
  const times = formatServiceTimes(plan?.serviceTimes);
  const sync = formatSyncedAt(roster.fetchedAt);
  const key = publicTeamKey(team);
  const groups = groupMembersByStatus(roster.members);

  return (
    <div className={`${content.page} ${styles.board}`} data-testid="missio-sundays-team" data-status="ok">
      <Link className={styles.back} href="/missio/sundays">
        Back to Sundays
      </Link>
      <p className={styles.eyebrow}>{when}</p>
      <div className={styles.hero}>
        <div className={styles.heroMain}>
          <h1 className={styles.title}>{heading}</h1>
          <p className={styles.sub}>{teamPublicSubtitle(team)}</p>
          {times ? (
            <p className={styles.meta}>
              <span className={styles.time}>{times}</span>
              {plan?.seriesTitle ? <span> · {plan.seriesTitle}</span> : null}
            </p>
          ) : plan?.seriesTitle ? (
            <p className={styles.meta}>{plan.seriesTitle}</p>
          ) : null}
          {sync ? <p className={styles.sync}>{sync}</p> : null}
        </div>
        {key ? (
          <div className={styles.heroActs}>
            <Link className={styles.btn} href={joinHref(key)}>
              Invite to serve
            </Link>
          </div>
        ) : null}
      </div>

      {roster.plans.length > 0 ? (
        <div className={styles.dates} role="navigation" aria-label="Upcoming Sundays">
          {roster.plans.map((item) => {
            const on = plan?.id === item.id;
            return (
              <Link
                key={item.id}
                href={teamHref(team.pcoTeamId, item.id)}
                className={on ? styles.chipOn : styles.chip}
                aria-current={on ? "page" : undefined}
              >
                {formatPlanChip(item)}
              </Link>
            );
          })}
        </div>
      ) : null}

      {roster.partial ? (
        <p className={styles.notice} role="status">
          Some blockouts or last-served dates couldn’t load from Planning Center. Everything else is current.
        </p>
      ) : null}

      {key ? (
        <div className={styles.heroActs} style={{ marginTop: 16 }}>
          <Link className={styles.btn} href={joinHref(key)}>
            Invite to serve
          </Link>
          <ShareJoinLink href={joinHref(key)} />
        </div>
      ) : (
        <p className={styles.note} style={{ marginTop: 16 }}>
          No public join link. People on this team are invited directly.
        </p>
      )}

      {plan?.id ? (
        <SundaysNotifyBoard
          planId={plan.id}
          pcoTeamId={team.pcoTeamId}
          members={notifyNameSources(roster.members)}
          data={notify}
        />
      ) : null}

      {groups.length === 0 ? (
        <p className={styles.notice}>No one is on this team for this Sunday.</p>
      ) : (
        <section aria-labelledby="sundays-roster-title">
          <h2 className={styles.rosterHeading} id="sundays-roster-title">
            Roster
          </h2>
          {groups.map((group) => (
            <section key={group.status} aria-labelledby={`roster-${group.status}`}>
              <h3 className={styles.groupTitle} id={`roster-${group.status}`}>
                {memberStatusLabel(group.status)}
              </h3>
              <div className={styles.members}>
                {group.members.map((member) => (
                  <MemberCard key={member.pcoPersonId} member={member} canViewContacts={canViewContacts} />
                ))}
              </div>
            </section>
          ))}
        </section>
      )}
    </div>
  );
}

function EmptySlots() {
  return (
    <div className={styles.slots} aria-hidden="true">
      <span />
      <span>
        <Calendar />
      </span>
      <span />
    </div>
  );
}

function pillClass(status: PcoRosterMemberStatus): string {
  if (status === "confirmed") return styles.pillFull;
  if (status === "pending") return styles.pillPending;
  if (status === "declined") return styles.pillUnfilled;
  return styles.pillInvite;
}

function MemberCard({ member, canViewContacts }: { member: PcoRosterMember; canViewContacts: boolean }) {
  const status = member.selectedPlan.status;
  const positions = member.selectedPlan.positions.length > 0 ? member.selectedPlan.positions : member.positions;
  const lastServed = formatLastServed(member.lastServedAt);
  const tel = canViewContacts ? telHref(member.phoneE164) : null;
  const wa = canViewContacts ? whatsappHref(member.phoneE164) : null;
  const mail = canViewContacts ? mailtoHref(member.email) : null;
  const rawPhone = canViewContacts && !tel && !wa ? member.phone?.trim() || null : null;

  return (
    <article className={styles.member} data-testid={`roster-member-${member.pcoPersonId}`}>
      <div className={styles.memberTop}>
        <div className={styles.tTitle}>
          <div className={styles.memberName}>{member.name}</div>
          {positions.length > 0 ? <p className={styles.memberMeta}>{positions.join(", ")}</p> : null}
        </div>
        <span className={pillClass(status)}>{memberStatusLabel(status)}</span>
      </div>

      {status === "declined" && member.selectedPlan.declineReason ? (
        <p className={styles.reason}>Reason: {member.selectedPlan.declineReason}</p>
      ) : null}

      {lastServed ? <p className={styles.memberMeta}>Last served {lastServed}</p> : null}

      {member.blockouts === null ? (
        <p className={styles.memberMeta}>Blockouts unavailable</p>
      ) : member.blockouts.length === 0 ? (
        <p className={styles.memberMeta}>No upcoming blockouts</p>
      ) : (
        <div>
          <p className={styles.memberMeta}>Blockouts</p>
          {member.blockouts.map((blockout, index) => (
            <p className={styles.memberMeta} key={`${blockout.startsAt}-${index}`}>
              {formatBlockout(blockout)}
            </p>
          ))}
        </div>
      )}

      {member.upcoming.length > 0 ? (
        <p className={styles.memberMeta}>
          Upcoming:{" "}
          {member.upcoming
            .map((item) => `${formatPlanChip({ sortDate: item.sortDate, dates: null })} · ${memberStatusLabel(item.status)}`)
            .join("; ")}
        </p>
      ) : null}

      {rawPhone ? <p className={styles.memberMeta}>{rawPhone}</p> : null}

      {tel || wa || mail ? (
        <div className={styles.contacts}>
          {tel ? (
            <a className={styles.btnGhost} href={tel}>
              Call
            </a>
          ) : null}
          {wa ? (
            <a className={styles.btnGhost} href={wa} target="_blank" rel="noopener noreferrer">
              WhatsApp
            </a>
          ) : null}
          {mail ? (
            <a className={styles.btnGhost} href={mail}>
              Email
            </a>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
