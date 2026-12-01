import type { ReactNode } from "react";
import Link from "next/link";
import { Calendar } from "lucide-react";
import { PCO_SUNDAYS_ENABLED } from "@/lib/missio/serve-join/flags";
import content from "./content.module.css";
import { ShareJoinLink } from "./sundays-actions";
import {
  filledCount,
  fillLabel,
  formatPlanDate,
  formatServiceTimes,
  formatSyncedAt,
  joinHref,
  publicTeamKey,
  sundayStatusCopy,
  teamDisplayName,
  teamFillState,
  teamHref,
  teamPublicSubtitle,
  filterSundayTeamsForViewer,
  type PcoSundayResult,
  type PcoSundayTeam,
  type SundayTeamsViewer,
} from "./sundays-types";
import { SundayDebrief } from "./sunday-feedback/debrief";
import type { SundayDebriefView } from "@/lib/missio/sunday-feedback/types";
import styles from "./sundays.module.css";

/**
 * The Sundays tab (boards M11a, M9). When PCO_SUNDAYS_ENABLED is off, this is
 * the original empty state and nothing more. When the flag is on, `result`
 * from loadMissioSundayPlan drives the board.
 */
export function MissioSundays({
  result,
  enabled = PCO_SUNDAYS_ENABLED,
  viewer,
  canOpenRoster = false,
  debrief,
}: {
  result?: PcoSundayResult | null;
  enabled?: boolean;
  /** Unused today: filterSundayTeamsForViewer returns every team, including for team_leader. */
  viewer?: SundayTeamsViewer | null;
  /** Pastor and team_leader may open the roster; coaches and house church leaders may not. */
  canOpenRoster?: boolean;
  /** Pastors-only Last Sunday notes. Hidden when omitted (flag off or not a pastor). */
  debrief?: SundayDebriefView | null;
}) {
  const panel = debrief ? <SundayDebrief view={debrief} /> : null;
  if (!enabled) return <WithDebrief panel={panel}><LegacyEmpty /></WithDebrief>;
  if (!result || result.status === "disabled") return <WithDebrief panel={panel}><LegacyEmpty /></WithDebrief>;
  if (result.status === "ok" && result.plan) {
    return (
      <WithDebrief panel={panel}>
        <SundaysBoard result={result} viewer={viewer} canOpenRoster={canOpenRoster} />
      </WithDebrief>
    );
  }
  return (
    <WithDebrief panel={panel}>
      <SundayStatusState status={result.status} fetchedAt={result.fetchedAt} />
    </WithDebrief>
  );
}

function WithDebrief({ panel, children }: { panel: ReactNode; children: ReactNode }) {
  return (
    <>
      {children}
      {panel}
    </>
  );
}

export function MissioSundaysForbidden() {
  return (
    <div className={`${content.page} ${styles.empty}`} data-testid="missio-sundays" data-status="forbidden">
      <h1 className={styles.emptyTitle}>You don’t have access</h1>
      <p className={styles.text}>Sundays is for Missio leaders.</p>
    </div>
  );
}

function LegacyEmpty() {
  return (
    <div className={`${content.page} ${styles.empty}`} data-testid="missio-sundays">
      <div className={styles.slots} aria-hidden="true">
        <span />
        <span>
          <Calendar />
        </span>
        <span />
      </div>
      <h1 className={styles.emptyTitle}>Sundays aren’t linked yet</h1>
      <p className={styles.text}>
        Sundays will show the Planning Center run sheet here: the next services, who’s serving and the plan notes.
      </p>
      <p className={styles.text}>Planning Center isn’t connected to the Hub yet, so there’s nothing to show.</p>
    </div>
  );
}

function SundayStatusState({
  status,
  fetchedAt,
}: {
  status: NonNullable<PcoSundayResult["status"]>;
  fetchedAt: string | null;
}) {
  const copy = sundayStatusCopy(status);
  const sync = formatSyncedAt(fetchedAt);
  const isError = status === "unavailable";
  return (
    <div className={`${content.page} ${styles.empty}`} data-testid="missio-sundays" data-status={status}>
      {isError ? (
        <div className={styles.errorIcon} aria-hidden="true">
          <ErrorMark />
        </div>
      ) : (
        <div className={styles.slots} aria-hidden="true">
          <span />
          <span>
            <Calendar />
          </span>
          <span />
        </div>
      )}
      <h1 className={styles.emptyTitle}>{copy.title}</h1>
      <p className={styles.text}>{copy.body}</p>
      {copy.body2 ? <p className={styles.text}>{copy.body2}</p> : null}
      {status === "no_upcoming_plan" && sync ? <p className={styles.sync}>{sync}</p> : null}
      {status === "no_upcoming_plan" ? (
        <div className={styles.heroActs}>
          <Link className={styles.btn} href="/serve/missio/join">
            Invite to serve
          </Link>
        </div>
      ) : null}
      {isError ? (
        <div className={styles.heroActs}>
          <Link className={styles.btn} href="/missio/sundays">
            Try again
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function ErrorMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v5" />
      <path d="M12 16h.01" />
    </svg>
  );
}

function SundaysBoard({
  result,
  viewer,
  canOpenRoster,
}: {
  result: PcoSundayResult;
  viewer?: SundayTeamsViewer | null;
  canOpenRoster: boolean;
}) {
  const plan = result.plan!;
  const heading = plan.seriesTitle?.trim() || plan.title?.trim() || "Missio Sunday";
  const when = formatPlanDate(plan);
  const times = formatServiceTimes(plan.serviceTimes);
  const sync = formatSyncedAt(result.fetchedAt);
  const teams = filterSundayTeamsForViewer(result.teams, viewer);
  const shortPublic = teams.filter((team) => {
    const state = teamFillState(team);
    return team.isPublic && (state === "short" || state === "unfilled");
  });
  const heroKey = publicTeamKey(shortPublic[0] ?? teams.find((team) => publicTeamKey(team) != null) ?? { hubTeamId: null, name: "", isPublic: false });

  return (
    <div className={`${content.page} ${styles.board}`} data-testid="missio-sundays" data-status="ok">
      <p className={styles.eyebrow}>Next Missio Sunday</p>
      <div className={styles.hero}>
        <div className={styles.heroMain}>
          <p className={styles.date}>{when}</p>
          <h1 className={styles.title}>{heading}</h1>
          {times ? (
            <p className={styles.meta}>
              <span className={styles.time}>{times}</span>
              <span> · From Planning Center</span>
            </p>
          ) : (
            <p className={styles.meta}>From Planning Center</p>
          )}
          {sync ? <p className={styles.sync}>{sync}</p> : null}
        </div>
        {heroKey ? (
          <div className={styles.heroActs}>
            <Link className={styles.btn} href={joinHref(heroKey)}>
              Invite to serve
            </Link>
          </div>
        ) : null}
      </div>

      {shortPublic.length > 0 ? <NeedsPeople teams={shortPublic} /> : null}

      <div className={styles.sectionHead}>
        <h2>Teams</h2>
        <p>Filled / needed</p>
      </div>
      <div className={styles.teams}>
        {teams.map((team) => (
          <TeamCard key={team.pcoTeamId} team={team} canOpenRoster={canOpenRoster} />
        ))}
      </div>
    </div>
  );
}
function NeedsPeople({ teams }: { teams: PcoSundayTeam[] }) {
  const firstKey = publicTeamKey(teams[0]!);
  const href = firstKey ? joinHref(firstKey) : "/serve/missio/join";
  return (
    <section className={styles.needs} aria-labelledby="sundays-needs-title">
      <h2 id="sundays-needs-title">Needs people</h2>
      <p>
        {teams.length === 1 ? "One public team is short for this Sunday." : `${formatCount(teams.length)} public teams are short for this Sunday.`}{" "}
        Worship Team, Service Leaders and Host stay invite-only.
      </p>
      <ul className={styles.needsList}>
        {teams.map((team) => (
          <li key={team.pcoTeamId}>
            <b>{teamDisplayName(team)}</b>
            <span>{needSummary(team)}</span>
          </li>
        ))}
      </ul>
      <div className={styles.heroActs}>
        <Link className={styles.btn} href={href}>
          Invite to serve
        </Link>
        <ShareJoinLink href={href} />
      </div>
    </section>
  );
}

function formatCount(n: number): string {
  const words = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
  return words[n] ?? String(n);
}

function needSummary(team: PcoSundayTeam): string {
  const openPositions = team.positions.filter((position) => position.stillNeeded > 0);
  if (openPositions.length === 1 && openPositions[0]!.stillNeeded === 1) {
    return `needs ${openPositions[0]!.name}`;
  }
  if (team.stillNeeded === 1) return "1 spot open";
  return `${team.stillNeeded} spots open`;
}

function TeamCard({ team, canOpenRoster }: { team: PcoSundayTeam; canOpenRoster: boolean }) {
  const state = teamFillState(team);
  const key = publicTeamKey(team);
  const filled = filledCount(team);
  const href = teamHref(team.pcoTeamId);
  const short = state === "short" || state === "unfilled";
  const pillClass =
    state === "full"
      ? styles.pillFull
      : state === "short"
        ? styles.pillShort
        : state === "unfilled"
          ? styles.pillUnfilled
          : state === "pending"
            ? styles.pillPending
            : styles.pillInvite;

  const head = (
    <>
      <div className={styles.tTitle}>
        <div className={styles.name}>{teamDisplayName(team)}</div>
        <div className={styles.sub}>{teamPublicSubtitle(team)}</div>
      </div>
      <div className={styles.tStat}>
        <span className={pillClass}>{fillLabel(state)}</span>
        {team.slots > 0 ? (
          <span className={styles.count}>
            {filled} of {team.slots}
          </span>
        ) : null}
      </div>
    </>
  );

  return (
    <article className={short && team.isPublic ? styles.teamShort : styles.team} data-testid={`sundays-team-${team.pcoTeamId}`}>
      {canOpenRoster ? (
        <Link href={href} className={styles.teamHead}>
          {head}
        </Link>
      ) : (
        <div className={styles.teamHead}>{head}</div>
      )}
      {team.slots > 0 ? <Meter team={team} /> : null}
      {team.positions.length > 0 ? (
        <div className={styles.positions}>
          {team.positions.map((position) => {
            const assigned = position.confirmed;
            const needed = position.slots;
            return (
              <div className={styles.pos} key={position.name}>
                <div className={styles.role}>{position.name}</div>
                <div className={styles.frac}>
                  {assigned} of {needed}
                </div>
                <div className={styles.posDetail}>
                  {position.stillNeeded > 0 ? (
                    <span className={styles.open}>
                      {position.stillNeeded === 1 ? "1 unfilled" : `${position.stillNeeded} unfilled`}
                    </span>
                  ) : null}
                  {position.pending > 0 ? (
                    <span className={styles.pendingNote}>
                      {position.stillNeeded > 0 ? " · " : ""}
                      {position.pending === 1 ? "1 awaiting confirm" : `${position.pending} awaiting confirm`}
                    </span>
                  ) : null}
                  {position.stillNeeded === 0 && position.pending === 0 && position.confirmed > 0 ? "Confirmed" : null}
                  {position.declined > 0 ? (
                    <span>
                      {position.confirmed || position.pending || position.stillNeeded ? " · " : ""}
                      {position.declined === 1 ? "1 declined" : `${position.declined} declined`}
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {!team.isPublic ? (
        <p className={styles.note}>No public join link. People on this team are invited directly.</p>
      ) : null}
      {key ? (
        <div className={styles.teamActs}>
          <Link className={styles.btn} href={joinHref(key)}>
            Invite to serve
          </Link>
          {short ? <ShareJoinLink href={joinHref(key)} /> : null}
        </div>
      ) : null}
      {canOpenRoster ? (
        <Link href={href} className={styles.viewRoster}>
          View roster
        </Link>
      ) : null}
    </article>
  );
}

function Meter({ team }: { team: PcoSundayTeam }) {
  const total = team.slots || 1;
  const ok = (team.confirmed / total) * 100;
  const pend = (team.pending / total) * 100;
  return (
    <div className={styles.meter} aria-hidden="true">
      <i className={styles.meterOk} style={{ width: `${ok}%` }} />
      <i className={styles.meterPend} style={{ width: `${pend}%` }} />
    </div>
  );
}
