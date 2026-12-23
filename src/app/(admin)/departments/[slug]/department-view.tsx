import type { ReactNode } from "react";
import Link from "next/link";
import { formatDayRange } from "@/lib/format/sa-time";
import { formatZarFromCents } from "@/lib/departments/money";
import { currentQuarter } from "@/lib/departments/quarter";
import { audienceLabel, serviceRoleLabel } from "@/lib/departments/data";
import { statusLabel, statusTone } from "@/lib/okrs/progress";
import type { DepartmentHome, HubService, RockStatus } from "@/lib/departments/ui-contract";
import type { DepartmentTab } from "@/lib/departments/data";
import { Masthead, MastheadAction, SectionBar, StatusPill, type Tone } from "@/components/ffsa";
import { DataTable, EmptyNote, SectionHeading, StackLink } from "@/components/ffsa/department-ui";
import { l10Pages } from "@/components/departments/l10/api";
import { songwritingHref } from "@/components/departments/songwriting/header";
import { trainingLmsPaths } from "./lms/has-training-lms";
import { pmPaths } from "@/components/departments/people-manager/client";
import { PeopleSubnav } from "@/components/departments/people-manager/header";
import { HUB_CONTEXT_LABEL, plainClusterLabel, plainClusterSubtitle } from "@/components/departments/department-helpers";
import { LiveL10Summary, LiveRequestsLeaveCard } from "@/components/departments/department-overview-snapshot";
import { cn } from "@/lib/utils/cn";

const ROCK_LABEL: Record<RockStatus, string> = {
  on_track: "On track",
  off_track: "Off track",
  done: "Done",
};

const ROCK_TONE: Record<RockStatus, Tone> = {
  on_track: "good",
  off_track: "warn",
  done: "quiet",
};

const PLAIN_TAB_LABEL: Partial<Record<DepartmentTab, string>> = {
  okrs: "Goals",
  rocks: "Quarterly goals",
};

const BTN_OUTLINE =
  "inline-flex min-h-11 items-center border border-ink bg-white px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-bone";
const BTN_SOLID =
  "inline-flex min-h-11 items-center border border-ink bg-ink px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-white";
const BTN_QUIET =
  "inline-flex min-h-11 items-center border border-border bg-white px-3.5 py-2 text-xs font-medium text-ink hover:border-ink";

export function DepartmentView({
  model,
  tab,
  tabs,
  services,
  hasL10Teams,
  hasSongwriting,
  hasTrainingLms,
  peopleManager,
}: {
  model: DepartmentHome;
  tab: DepartmentTab;
  tabs: { key: string; label: string; href: string }[];
  services: HubService[];
  /** From the page loader: this department has an active L10 team the viewer can see. */
  hasL10Teams?: boolean;
  /** From the page loader: this department has songwriting data the viewer can see. */
  hasSongwriting?: boolean;
  /** From the page loader: Training owns the Classroom / LMS service. */
  hasTrainingLms?: boolean;
  /** From the page loader: the viewer can use this department's People Manager (member, leader or admin). */
  peopleManager?: { canUse: boolean; canRequest: boolean; canManage: boolean; isAdmin?: boolean };
}) {
  const { department, access } = model;
  const leaders = (model.people ?? []).filter((person) => person.capacity === "leader");
  const lead = leaders.length > 0 ? leaders.map((person) => person.name).join(", ") : "No lead assigned yet";
  const paths = pmPaths(department.slug);
  const membership = department.viewerMembership;

  const runServices = (model.servicesRun ?? []).flatMap((run) => {
    const service = services.find((item) => item.id === run.serviceId);
    return service ? [{ ...service, role: run.role }] : [];
  });

  return (
    <div className="min-w-0 pb-10">
      <Masthead
        context={HUB_CONTEXT_LABEL + " · " + plainClusterLabel(department.cluster)}
        title={department.name}
        actions={
          access.canSeeDepartmentDetail && (peopleManager?.canRequest || hasL10Teams) ? (
            <>
              {peopleManager?.canRequest ? <MastheadAction href={paths.request}>Request time off</MastheadAction> : null}
              {hasL10Teams ? (
                <Link
                  href={l10Pages(department.slug).teams}
                  className="inline-flex min-h-11 shrink-0 items-center border border-ink bg-bone px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2"
                >
                  Weekly meetings
                </Link>
              ) : null}
            </>
          ) : undefined
        }
      />

      {department.parentName || membership !== "none" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-bone px-5 py-2.5 text-sm text-[color:var(--text-secondary)] md:px-8">
          <div>
            {department.parentName ? (
              <span>{"Sits under " + department.parentName}</span>
            ) : (
              <span>{membership === "leader" ? "Your home department · you lead here" : "Your home department"}</span>
            )}
          </div>
          {membership !== "none" ? (
            <StatusPill tone={membership === "leader" ? "good" : "quiet"}>
              {membership === "leader" ? "Your department · Leader" : "Your department · Member"}
            </StatusPill>
          ) : null}
        </div>
      ) : null}

      {tabs.length > 0 ? (
        <nav aria-label={department.name} className="flex flex-wrap gap-1.5 border-b border-border bg-white px-5 py-2.5 md:px-8">
          {tabs.map((item) => {
            const on = item.key === tab;
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center border px-3.5 py-2 text-sm font-medium transition-colors",
                  on ? "border-ink bg-ink text-white" : "border-transparent text-[color:var(--text-secondary)] hover:border-border hover:text-ink"
                )}
              >
                {PLAIN_TAB_LABEL[item.key as DepartmentTab] ?? item.label}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {tab === "overview" && access.canSeeDepartmentDetail ? (
        <OverviewTab
          model={model}
          lead={lead}
          runServices={runServices}
          hasL10Teams={Boolean(hasL10Teams)}
          hasSongwriting={Boolean(hasSongwriting)}
          hasTrainingLms={Boolean(hasTrainingLms)}
          peopleManager={peopleManager}
        />
      ) : null}

      {tab === "people" && access.canSeeDepartmentDetail && peopleManager?.canUse ? (
        <PeopleSubnav
          slug={department.slug}
          active="roster"
          canRequest={peopleManager.canRequest}
          canManage={peopleManager.canManage}
        />
      ) : null}
      {tab === "people" && access.canSeeDepartmentDetail ? (
        <PeopleTab
          model={model}
          canManageTeam={department.viewerMembership === "leader" || Boolean(peopleManager?.isAdmin)}
          canManageAccess={Boolean(peopleManager?.isAdmin)}
        />
      ) : null}
      {tab === "okrs" && access.canSeeDepartmentDetail ? <OkrsTab model={model} /> : null}
      {tab === "rocks" && access.canSeeDepartmentDetail ? <RocksTab model={model} hasL10Teams={Boolean(hasL10Teams)} /> : null}
      {tab === "budget" && access.canSeeBudget ? <BudgetTab model={model} /> : null}
      {tab === "services" && access.canSeeDepartmentDetail ? <ServicesTab model={model} services={services} /> : null}
    </div>
  );
}

function OverviewTab({
  model,
  lead,
  runServices,
  hasL10Teams,
  hasSongwriting,
  hasTrainingLms,
  peopleManager,
}: {
  model: DepartmentHome;
  lead: string;
  runServices: (HubService & { role: "owner" | "manager" | "moderator" })[];
  hasL10Teams: boolean;
  hasSongwriting: boolean;
  hasTrainingLms: boolean;
  peopleManager?: { canUse: boolean; canRequest: boolean; canManage: boolean };
}) {
  const { department } = model;
  const rocks = model.rocks ?? [];
  const quarter = currentQuarter();
  const hasTools = runServices.length > 0 || hasSongwriting || hasL10Teams || hasTrainingLms || Boolean(peopleManager?.canUse);

  return (
    <div>
      {/* 1. Services */}
      <SectionBar
        title={runServices.length > 0 ? "Services owned by " + department.name : "Services & tools"}
        meta={runServices.length > 0 ? runServices.length + (runServices.length === 1 ? " service" : " services") : undefined}
      />
      <div className="grid gap-3 px-5 py-4 md:grid-cols-2 md:px-8">
        {runServices.map((service) => (
          <Link key={service.id} href={service.href} className="flex min-h-11 flex-col justify-between border border-border bg-white p-4 hover:border-ink">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-ink">{service.name}</h3>
                <StatusPill tone="quiet">{serviceRoleLabel(service.role)}</StatusPill>
              </div>
              <p className="mt-1 text-sm text-[color:var(--text-secondary)]">{service.summary}</p>
            </div>
            <p className="mt-3 text-xs font-medium text-[color:var(--text-muted)]">
              Owned by {department.name} · {audienceLabel(service.audience)}
            </p>
          </Link>
        ))}

        {hasL10Teams ? <L10HomeLinkView slug={department.slug} /> : null}
        {peopleManager?.canUse ? <PeopleManagerHomeLinkView slug={department.slug} canManage={peopleManager.canManage} /> : null}
        {hasSongwriting ? <SongwritingHomeLinkView slug={department.slug} /> : null}
        {hasTrainingLms ? <TrainingLmsHomeLinkView slug={department.slug} /> : null}

        {!hasTools ? (
          <div className="border border-border bg-white p-4 md:col-span-2">
            <p className="text-sm font-medium text-ink">This department doesn&apos;t run a base-wide service yet</p>
            <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
              You can still book rooms and vehicles, ask for time off, and find other support under Services.
            </p>
            <Link href="/services" className={cn(BTN_OUTLINE, "mt-3")}>
              Open Services
            </Link>
          </div>
        ) : null}
      </div>

      {/* 2. L10 & Rocks snapshot */}
      <SectionBar title="Weekly meetings & quarterly goals" meta={quarter} />
      <p className="px-5 pt-3 text-sm text-[color:var(--text-secondary)] md:px-8">
        L10 is your team&apos;s short weekly meeting. Quarterly goals, called rocks, are the big goals for the next 90 days.
      </p>
      <div className="px-5 py-4 md:px-8">
        {rocks.length > 0 ? (
          <div className="grid gap-2.5 md:grid-cols-2">
            {rocks.slice(0, 4).map((rock) => (
              <div key={rock.id} className="border border-border bg-white p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-sm font-medium text-ink">{rock.title}</p>
                  <StatusPill tone={ROCK_TONE[rock.status]}>{ROCK_LABEL[rock.status]}</StatusPill>
                </div>
                <p className="mt-1.5 text-xs text-[color:var(--text-secondary)]">
                  {rock.owner}
                  {rock.dueOn ? " · Due " + formatDayRange(rock.dueOn) : ""}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <div className="border border-border bg-white p-4">
            <p className="text-sm font-medium text-ink">No quarterly rocks set for {quarter} yet</p>
            <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
              Quarterly rocks are your team&apos;s most important goals for the next 90 days.
              {hasL10Teams ? " Your team reviews them in its weekly L10 meeting (a short weekly check-in)." : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {hasL10Teams ? (
                <Link href={l10Pages(department.slug).teams} className={BTN_SOLID}>
                  Open L10 meetings
                </Link>
              ) : null}
              {model.okrs ? (
                <Link href={model.okrs.href} className={BTN_QUIET}>
                  View team goals
                </Link>
              ) : null}
            </div>
          </div>
        )}
        <LiveL10Summary slug={department.slug} enabled={hasL10Teams} />
      </div>

      {/* 3. Requests & Leave */}
      <SectionBar title="Requests & leave" />
      <LiveRequestsLeaveCard
        slug={department.slug}
        canUse={Boolean(peopleManager?.canUse)}
        canRequest={Boolean(peopleManager?.canRequest)}
        canManage={Boolean(peopleManager?.canManage)}
      />

      {/* 4. About */}
      <SectionBar title="About this department" />
      <div className="px-5 py-4 md:px-8">
        <p className="max-w-prose text-sm text-ink">{department.purpose?.trim() || plainClusterSubtitle(department.cluster)}</p>
        <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Area" value={plainClusterLabel(department.cluster)} />
          <Fact label="Lead" value={lead} />
          {department.memberCount != null ? (
            <Fact label="Team size" value={department.memberCount === 1 ? "1 person" : department.memberCount + " people"} />
          ) : null}
          {(model.subMinistries ?? []).length > 0 ? (
            <Fact label="Includes" value={(model.subMinistries ?? []).map((ministry) => ministry.name).join(", ")} />
          ) : null}
        </dl>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="border border-border bg-white p-3">
      <dt className="text-xs font-medium uppercase tracking-[0.08em] text-[color:var(--text-muted)]">{label}</dt>
      <dd className="mt-1 text-sm font-medium text-ink">{value}</dd>
    </div>
  );
}

function PersonCard({
  person,
  departmentName,
  showEmail,
}: {
  person: { name: string; capacity: "leader" | "member"; role?: string; email: string | null };
  departmentName: string;
  showEmail: boolean;
}) {
  return (
    <div className="border border-border bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink">{person.name}</p>
        <StatusPill tone={person.capacity === "leader" ? "good" : "quiet"}>{person.capacity === "leader" ? "Leader" : "Member"}</StatusPill>
      </div>
      <dl className="mt-2 grid gap-1 text-xs text-[color:var(--text-secondary)]">
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-[color:var(--text-muted)]">Department</dt>
          <dd className="text-ink">{departmentName}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-[color:var(--text-muted)]">Job description</dt>
          <dd className="text-ink">{person.role?.trim() || "Not set yet"}</dd>
        </div>
        {showEmail ? (
          <div className="flex gap-2">
            <dt className="w-28 shrink-0 text-[color:var(--text-muted)]">Email</dt>
            <dd className="break-all text-ink">{person.email ?? "Not listed"}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

function PeopleTab({
  model,
  canManageTeam,
  canManageAccess,
}: {
  model: DepartmentHome;
  /** Department leaders and Hub admins can open Ministries; other members are sent back to Home there. */
  canManageTeam: boolean;
  /** Only Hub admins can open Users, where extra access is managed. */
  canManageAccess: boolean;
}) {
  const people = model.people ?? [];
  const listed = people.length;
  const count = model.department.memberCount;
  const rest = count == null ? null : count - listed;
  const showEmail = model.access.canSeePeopleEmails;
  const deptName = model.department.name;

  return (
    <>
      <SectionHeading title="Team" meta={count == null ? undefined : count === 1 ? "1 person" : count + " people"} />
      {listed === 0 ? (
        <EmptyNote title="No team members are listed here yet">
          <p>
            {canManageTeam
              ? "Add leaders and team members in Ministries so everyone knows who is on " + deptName + "."
              : "When leaders add people to " + deptName + ", they will appear here."}
          </p>
          {canManageTeam ? (
            <Link href="/ministry" className={cn(BTN_OUTLINE, "mt-3")}>
              Manage team
            </Link>
          ) : null}
        </EmptyNote>
      ) : (
        <>
          <div className="grid gap-2.5 px-5 py-3 md:hidden">
            {people.map((person, index) => (
              <PersonCard key={person.name + "-" + index} person={person} departmentName={deptName} showEmail={showEmail} />
            ))}
          </div>

          <div className="hidden md:block">
            <DataTable
              caption={"People on " + deptName}
              columns={showEmail ? ["Name", "Department", "Job description", "Role", "Email"] : ["Name", "Department", "Job description", "Role"]}
              rows={people.map((person) => {
                const base = [
                  person.name,
                  deptName,
                  person.role?.trim() || "Not set yet",
                  person.capacity === "leader" ? "Leader" : "Member",
                ];
                return showEmail ? [...base, person.email ?? "Not listed"] : base;
              })}
            />
          </div>

          <div className="mx-5 my-4 border border-border bg-bone p-4 md:mx-8">
            <p className="text-sm font-semibold text-ink">Department, job description &amp; extra access</p>
            <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
              {rest != null && rest > 0
                ? rest + " more " + (rest === 1 ? "person is" : "people are") + " part of this team. "
                : ""}
              What someone sees first in the Hub follows their department and job description. Extra access to other
              departments or services is given separately in Hub user settings.
            </p>
            {canManageTeam || canManageAccess ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {canManageTeam ? (
                  <Link href="/ministry" className={BTN_OUTLINE}>
                    Manage team &amp; job descriptions
                  </Link>
                ) : null}
                {canManageAccess ? (
                  <Link href="/users" className={BTN_QUIET}>
                    Manage extra access
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}
      {(model.subMinistries ?? []).map((ministry) => (
        <SubMinistryPeople key={ministry.slug} ministry={ministry} showEmail={showEmail} canManageTeam={canManageTeam} />
      ))}
    </>
  );
}

function SubMinistryPeople({
  ministry,
  showEmail,
  canManageTeam,
}: {
  ministry: NonNullable<DepartmentHome["subMinistries"]>[number];
  showEmail: boolean;
  canManageTeam: boolean;
}) {
  return (
    <>
      <SectionHeading title={ministry.name} meta="Part of this department" />
      {ministry.purpose ? (
        <p className="max-w-prose px-5 py-3 text-sm text-[color:var(--text-secondary)] md:px-8">{ministry.purpose}</p>
      ) : null}
      {ministry.people.length === 0 ? (
        <EmptyNote title={"No names are listed for " + ministry.name + " yet"}>
          <p>
            {ministry.memberCount === 1 ? "1 person is" : ministry.memberCount + " people are"} part of {ministry.name}. Update the team in
            Ministries to show names here.
          </p>
          {canManageTeam ? (
            <Link href="/ministry" className={cn(BTN_QUIET, "mt-3")}>
              Manage team
            </Link>
          ) : null}
        </EmptyNote>
      ) : (
        <>
          <div className="grid gap-2.5 px-5 py-3 md:hidden">
            {(ministry.people ?? []).map((person, index) => (
              <PersonCard key={person.name + "-" + index} person={person} departmentName={ministry.name} showEmail={showEmail} />
            ))}
          </div>
          <div className="hidden md:block">
            <DataTable
              caption={"People on " + ministry.name}
              columns={showEmail ? ["Name", "Job description", "Role", "Email"] : ["Name", "Job description", "Role"]}
              rows={(ministry.people ?? []).map((person) => {
                const base = [person.name, person.role?.trim() || "Not set yet", person.capacity === "leader" ? "Leader" : "Member"];
                return showEmail ? [...base, person.email ?? "Not listed"] : base;
              })}
            />
          </div>
        </>
      )}
    </>
  );
}

function OkrsTab({ model }: { model: DepartmentHome }) {
  const okrs = model.okrs;
  if (!okrs) return null;
  const cycleTitle = okrs.cycleName ? okrs.cycleName + " goals" : "Current goals";

  return (
    <>
      <SectionHeading title={cycleTitle} meta="Team goals" />
      <div className="px-5 py-3 md:px-8">
        <Link href={okrs.href} className={BTN_OUTLINE}>
          Open goals
        </Link>
      </div>
      {okrs.objectives.length === 0 ? (
        <EmptyNote title={"No goals added for " + cycleTitle + " yet"}>
          <p>Add your department&apos;s goals so the team can track progress together.</p>
        </EmptyNote>
      ) : (
        <>
          <div className="grid gap-2.5 px-5 py-3 md:hidden">
            {okrs.objectives.flatMap((objective) =>
              objective.keyResults.map((result) => (
                <div key={result.id} className="border border-border bg-white p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="text-sm font-medium text-ink">{result.label ? objective.title + " · " + result.label : objective.title}</p>
                    <StatusPill tone={statusTone(result.status)}>{statusLabel(result.status)}</StatusPill>
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="hidden md:block">
            <DataTable
              caption={"Goals for " + model.department.name}
              columns={["Goal", "Status"]}
              rows={okrs.objectives.flatMap((objective) =>
                objective.keyResults.map((result) => [
                  result.label ? objective.title + " · " + result.label : objective.title,
                  <StatusPill key={result.id} tone={statusTone(result.status)}>
                    {statusLabel(result.status)}
                  </StatusPill>,
                ])
              )}
            />
          </div>
        </>
      )}
    </>
  );
}

function RocksTab({ model, hasL10Teams }: { model: DepartmentHome; hasL10Teams: boolean }) {
  const rocks = model.rocks ?? [];
  const quarter = currentQuarter();
  return (
    <>
      <SectionHeading title="Quarterly goals (rocks)" meta={quarter} />
      {rocks.length === 0 ? (
        <EmptyNote title={"No quarterly rocks for " + quarter + " yet"}>
          <p>Rocks are the most important goals your department wants to finish this quarter, usually three to seven of them.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {hasL10Teams ? (
              <Link href={l10Pages(model.department.slug).teams} className={BTN_SOLID}>
                Open L10 meetings
              </Link>
            ) : null}
            {model.okrs ? (
              <Link href={model.okrs.href} className={BTN_QUIET}>
                Open goals
              </Link>
            ) : null}
          </div>
        </EmptyNote>
      ) : (
        <>
          <div className="grid gap-2.5 px-5 py-3 md:hidden">
            {rocks.map((rock) => (
              <div key={rock.id} className="border border-border bg-white p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-sm font-medium text-ink">{rock.title}</p>
                  <StatusPill tone={ROCK_TONE[rock.status]}>{ROCK_LABEL[rock.status]}</StatusPill>
                </div>
                <p className="mt-1.5 text-xs text-[color:var(--text-secondary)]">
                  {rock.owner} · {rock.dueOn ? formatDayRange(rock.dueOn) : "No due date"}
                </p>
              </div>
            ))}
          </div>
          <div className="hidden md:block">
            <DataTable
              caption={"Rocks for " + model.department.name}
              columns={["Rock", "Owner", "Status", "Due"]}
              rows={rocks.map((rock) => [
                rock.title,
                rock.owner,
                <StatusPill key={rock.id} tone={ROCK_TONE[rock.status]}>
                  {ROCK_LABEL[rock.status]}
                </StatusPill>,
                rock.dueOn ? formatDayRange(rock.dueOn) : "No due date",
              ])}
            />
          </div>
        </>
      )}
    </>
  );
}

function BudgetTab({ model }: { model: DepartmentHome }) {
  const budget = model.budget;
  if (!budget) return null;
  const links = budget.links ?? [];
  const budgetTotal = links.reduce((sum, link) => sum + link.budgetCents, 0);
  const spentTotal = links.reduce((sum, link) => sum + link.spentCents, 0);
  return (
    <>
      <SectionHeading title="Budget" meta="South African rand (ZAR)" />
      {links.length === 0 ? (
        <EmptyNote title="No finance project linked yet">
          <p>Ask Finances &amp; Legal to link a budget when this department is ready to track spending here.</p>
        </EmptyNote>
      ) : (
        <>
          <div className="grid gap-2.5 px-5 py-3 md:hidden">
            {links.map((link, index) => (
              <div key={(link.projectId ?? link.name ?? "proj") + "-" + index} className="border border-border bg-white p-3.5">
                <p className="text-sm font-semibold text-ink">{link.name ?? "Unnamed project"}</p>
                <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                  <Money label="Budget" cents={link.budgetCents} />
                  <Money label="Spent" cents={link.spentCents} />
                  <Money label="Left" cents={link.budgetCents - link.spentCents} />
                </div>
              </div>
            ))}
            <div className="border border-ink bg-bone p-3.5">
              <p className="text-sm font-semibold text-ink">Total</p>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <Money label="Budget" cents={budgetTotal} />
                <Money label="Spent" cents={spentTotal} />
                <Money label="Left" cents={budgetTotal - spentTotal} />
              </div>
            </div>
          </div>

          <div className="hidden md:block">
            <DataTable
              caption={"Budget for " + model.department.name}
              columns={["Project", "Budget", "Spent", "Left"]}
              rows={[
                ...links.map((link) => [
                  link.name ?? "Unnamed project",
                  formatZarFromCents(link.budgetCents),
                  formatZarFromCents(link.spentCents),
                  formatZarFromCents(link.budgetCents - link.spentCents),
                ]),
                ["Total", formatZarFromCents(budgetTotal), formatZarFromCents(spentTotal), formatZarFromCents(budgetTotal - spentTotal)],
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}

function Money({ label, cents }: { label: string; cents: number }) {
  return (
    <div>
      <p className="text-[color:var(--text-muted)]">{label}</p>
      <p className="font-medium tabular-nums text-ink">{formatZarFromCents(cents)}</p>
    </div>
  );
}

function ServicesTab({ model, services: catalogue }: { model: DepartmentHome; services: HubService[] }) {
  const services = (model.servicesRun ?? []).flatMap((run) => {
    const service = catalogue.find((item) => item.id === run.serviceId);
    return service ? [{ ...service, role: run.role }] : [];
  });
  return (
    <>
      <SectionHeading title={"Services owned by " + model.department.name} />
      {services.length === 0 ? (
        <EmptyNote title="This department doesn't run a base-wide service">
          <p>Open Services to book rooms and vehicles, ask for time off, or get help from other teams.</p>
          <Link href="/services" className={cn(BTN_OUTLINE, "mt-3")}>
            Browse all services
          </Link>
        </EmptyNote>
      ) : (
        services.map((service) => (
          <StackLink
            key={service.id}
            href={service.href}
            title={service.name}
            meta={"Owned by " + model.department.name + " · " + serviceRoleLabel(service.role) + " · " + audienceLabel(service.audience)}
          />
        ))
      )}
    </>
  );
}

function ToolCard({ href, title, meta, cta }: { href: string; title: string; meta: string; cta: string }) {
  return (
    <Link href={href} className="flex min-h-11 flex-col justify-between border border-border bg-white p-4 hover:border-ink">
      <div>
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        <p className="mt-1 text-sm text-[color:var(--text-secondary)]">{meta}</p>
      </div>
      <p className="mt-3 text-xs font-medium text-ink">{cta} →</p>
    </Link>
  );
}

export function L10HomeLinkView({ slug }: { slug: string }) {
  return (
    <ToolCard
      href={l10Pages(slug).teams}
      title="Weekly team meetings (L10)"
      meta="A short weekly check-in on goals, numbers and issues"
      cta="Open meetings"
    />
  );
}

export function SongwritingHomeLinkView({ slug }: { slug: string }) {
  return <ToolCard href={songwritingHref(slug)} title="Songwriting" meta="Nations, trainings and the Song Library" cta="Open Songwriting" />;
}

export function TrainingLmsHomeLinkView({ slug }: { slug: string }) {
  return (
    <ToolCard
      href={trainingLmsPaths(slug).home}
      title="Classroom & LMS"
      meta="School classrooms, grading queue, and gradebook"
      cta="Open Classroom & LMS"
    />
  );
}

export function PeopleManagerHomeLinkView({ slug, canManage }: { slug: string; canManage: boolean }) {
  const paths = pmPaths(slug);
  return (
    <ToolCard
      href={canManage ? paths.home : paths.mine}
      title="People Manager"
      meta="Time off, who's away, and block-outs"
      cta={canManage ? "Open People Manager" : "Open my time off"}
    />
  );
}
