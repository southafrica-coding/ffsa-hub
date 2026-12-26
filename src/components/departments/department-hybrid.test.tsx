import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DepartmentAccess, DepartmentHome, HubService } from "@/lib/departments/ui-contract";
import { DepartmentView } from "@/app/(admin)/departments/[slug]/department-view";
import { departmentServiceItems } from "@/components/departments/department-service-switcher";
import { summariseTeamDetails } from "@/components/departments/department-l10-glance";

const access: DepartmentAccess = {
  canSeeDepartmentDetail: true,
  canSeeBudget: true,
  canEditBudget: false,
  canEditRocks: false,
  canSeePeopleEmails: false,
};

const services: HubService[] = [
  {
    id: "song-library",
    name: "Song Library",
    summary: "Songs and charts",
    href: "/song-library",
    moduleId: "song-library",
    owners: [{ slug: "prayer_and_worship", role: "owner" }],
    audience: "all_signed_in",
  },
  {
    id: "gear-hire",
    name: "Gear hire",
    summary: "Borrow gear",
    href: "/bookings/equipment",
    moduleId: "equipment",
    owners: [{ slug: "prayer_and_worship", role: "owner" }],
    audience: "all_signed_in",
  },
];

function home(): DepartmentHome {
  return {
    department: {
      slug: "prayer_and_worship",
      name: "Prayer & Worship",
      cluster: "inward",
      parentSlug: null,
      parentName: null,
      purpose: "Lead the church in prayer and worship",
      memberCount: 12,
      active: true,
      budgetOnly: false,
      viewerMembership: "leader",
      access,
    },
    access,
    viewerMemberships: [{ departmentSlug: "prayer_and_worship", capacity: "leader", isPointLeader: true }],
    people: [{ name: "Example Leader", capacity: "leader", email: null }],
    okrs: {
      departmentSlug: "prayer_and_worship",
      cycleName: "Q4 2026",
      cycleSlug: "q4-2026",
      href: "/okrs",
      objectives: [
        {
          title: "Grow prayer teams",
          keyResults: [
            { id: "kr-1", label: "Train 4 leaders", description: "", status: "moving_forward" },
            { id: "kr-2", label: null, description: "", status: "stuck" },
          ],
        },
      ],
    },
    rocks: [
      { id: "r1", departmentSlug: "prayer_and_worship", title: "Launch new prayer rota", owner: "Example Leader", status: "on_track", dueOn: null, quarter: "Q4 2026" },
      { id: "r2", departmentSlug: "prayer_and_worship", title: "Refresh stage sound", owner: "Example Member", status: "off_track", dueOn: null, quarter: "Q4 2026" },
      { id: "r3", departmentSlug: "prayer_and_worship", title: "Update song charts", owner: "Example Member", status: "done", dueOn: null, quarter: "Q4 2026" },
    ],
    budget: { links: [] } as unknown as DepartmentHome["budget"],
    servicesRun: [
      { serviceId: "song-library", role: "owner" },
      { serviceId: "gear-hire", role: "owner" },
    ],
    subMinistries: [],
  };
}

const tabs = [
  { key: "overview", label: "Overview", href: "/departments/prayer_and_worship" },
  { key: "people", label: "People", href: "/departments/prayer_and_worship?tab=people" },
  { key: "okrs", label: "OKRs", href: "/departments/prayer_and_worship?tab=okrs" },
  { key: "rocks", label: "Rocks", href: "/departments/prayer_and_worship?tab=rocks" },
  { key: "services", label: "Services", href: "/departments/prayer_and_worship?tab=services" },
  { key: "budget", label: "Budget", href: "/departments/prayer_and_worship?tab=budget" },
];

function render(tab: "overview" | "people" | "okrs" | "services" = "overview") {
  return renderToStaticMarkup(
    <DepartmentView
      model={home()}
      tab={tab}
      tabs={tabs}
      services={services}
      hasL10Teams
      hasSongwriting
      peopleManager={{ canUse: true, canRequest: true, canManage: true }}
    />
  );
}

function tabNav(html: string): string {
  const start = html.indexOf('<nav aria-label="Prayer &amp; Worship"');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</nav>", start));
}

describe("department pages hybrid direction (FL-74)", () => {
  it("shows the cockpit at a glance: weekly scorecard, quarterly goals (rocks) and team goals (OKRs)", () => {
    const html = render();
    expect(html).toContain("data-department-cockpit");
    expect(html).toContain("data-cockpit-scorecard");
    expect(html).toContain("Weekly scorecard");
    expect(html).toContain("data-cockpit-rocks");
    expect(html).toContain("Quarterly goals");
    expect(html).toContain("Launch new prayer rota");
    expect(html).toContain("1 off track · 1 done");
    expect(html).toContain("data-cockpit-okrs");
    expect(html).toContain("Team goals");
    expect(html).toContain("Grow prayer teams · Train 4 leaders");
  });

  it("puts a top service switcher in the header with the department's services and tools", () => {
    const html = render();
    const start = html.indexOf("data-department-service-switcher");
    expect(start).toBeGreaterThan(-1);
    const switcher = html.slice(start, html.indexOf("</nav>", start));
    expect(switcher).toContain("Manage a service");
    expect(switcher).toContain('href="/song-library"');
    expect(switcher).toContain('href="/bookings/equipment"');
    expect(switcher).toContain('href="/departments/prayer_and_worship/songwriting"');
    expect(switcher).toContain('href="/departments/prayer_and_worship/people-manager"');
    // The switcher sits above the tab row.
    expect(start).toBeLessThan(html.indexOf('<nav aria-label="Prayer &amp; Worship"'));
  });

  it("has no Services tab, and keeps People, Goals, quarterly goals, L10 and Budget tabs", () => {
    const nav = tabNav(render());
    expect(nav).not.toContain("?tab=services");
    expect(nav).not.toContain(">Services<");
    expect(nav).toContain(">Overview<");
    expect(nav).toContain('href="/departments/prayer_and_worship?tab=people"');
    expect(nav).toContain(">People<");
    expect(nav).toContain('href="/departments/prayer_and_worship?tab=okrs"');
    expect(nav).toContain('href="/departments/prayer_and_worship/l10"');
    expect(nav).toContain(">Budget<");
  });

  it("lands an old ?tab=services link on the overview instead of a Services tab", () => {
    const html = render("services");
    expect(html).toContain("data-department-cockpit");
    expect(html).not.toContain("Services owned by");
  });

  it("keeps the People tab, People Manager and the /okrs link working", () => {
    const people = render("people");
    expect(people).toContain("Example Leader");
    expect(people).toContain('href="/departments/prayer_and_worship/people-manager"');
    const okrs = render("okrs");
    expect(okrs).toContain('href="/okrs"');
    expect(render()).toContain('href="/okrs"');
  });

  it("builds switcher items only for what the viewer can open", () => {
    const items = departmentServiceItems({
      slug: "prayer_and_worship",
      servicesRun: [{ serviceId: "song-library", role: "owner" }],
      services,
      hasSongwriting: false,
      peopleManager: { canUse: false, canManage: false },
      hasL10Teams: false,
    });
    expect(items.map((item) => item.label)).toEqual(["Song Library"]);
  });

  it("summarises live scorecard rows, rocks, to-dos and issues across teams", () => {
    const summary = summariseTeamDetails(
      [
        {
          team: { name: "P&W Leaders" },
          measurables: [
            { id: "m1", title: "Prayer sets held", owner_id: null, unit: "number", goal_value: 5, goal_direction: "at_least", sort_order: 1, is_active: true },
            { id: "m2", title: "Songs ready", owner_id: null, unit: "number", goal_value: 3, goal_direction: "at_least", sort_order: 2, is_active: true },
          ],
          measurable_values: [
            { measurable_id: "m1", week_start: "2026-12-14", value: 6 },
            { measurable_id: "m2", week_start: "2026-12-14", value: 1 },
          ],
          rocks: [
            { id: "a", title: "A", owner_user_id: null, status: "on_track", due_on: null, quarter: "Q4 2026" },
            { id: "b", title: "B", owner_user_id: null, status: "done", due_on: null, quarter: "Q4 2026" },
          ],
          todos: [{ done: false }, { done: true }],
          issues: [{ status: "open" }, { status: "solved" }],
        },
      ],
      "2026-12-14"
    );
    expect(summary.scorecard.map((row) => [row.title, row.value, row.status])).toEqual([
      ["Prayer sets held", "6", "on"],
      ["Songs ready", "1", "off"],
    ]);
    expect(summary.onTrack).toBe(1);
    expect(summary.measured).toBe(2);
    expect(summary.rocks).toEqual({ onTrack: 1, offTrack: 0, done: 1, total: 2 });
    expect(summary.openTodos).toBe(1);
    expect(summary.openIssues).toBe(1);
  });

  it("shows Classroom & LMS once on the Training overview (top switcher only)", () => {
    const model = home();
    model.department = { ...model.department, slug: "training", name: "Training" };
    model.servicesRun = [];
    const html = renderToStaticMarkup(
      <DepartmentView
        model={model}
        tab="overview"
        tabs={tabs.map((item) => ({ ...item, href: item.href.replace("prayer_and_worship", "training") }))}
        services={services}
        hasTrainingLms
      />
    );
    expect(html.match(/Classroom &amp; LMS/g)).toHaveLength(1);
    expect(html).toContain('href="/departments/training/lms"');
    expect(html).not.toContain("Open Classroom &amp; LMS");
  });

  it("uses plain English instead of rocks jargon in helper text", () => {
    const overview = render();
    expect(overview).not.toContain("Rocks ·");
    const rocks = renderToStaticMarkup(
      <DepartmentView model={home()} tab="rocks" tabs={tabs} services={services} hasL10Teams />
    );
    expect(rocks).toContain("Quarterly goals");
    expect(rocks).not.toMatch(/quarterly rocks|Quarterly goals \(rocks\)|>Rock</);
  });
});
