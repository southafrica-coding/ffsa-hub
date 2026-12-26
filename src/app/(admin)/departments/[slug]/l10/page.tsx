import type { Metadata } from "next";
import Link from "next/link";
import { TeamPicker } from "@/components/departments/l10/team-picker";
import { DepartmentCockpit } from "@/components/departments/department-cockpit";
import { DepartmentServiceSwitcher, departmentServiceItems } from "@/components/departments/department-service-switcher";
import { loadDepartmentHomeForViewer, loadServicesForViewer } from "@/lib/departments";
import { tabHref, tabLabel, visibleTabs } from "@/lib/departments/data";
import type { DepartmentTab } from "@/lib/departments/data";
import { sessionClient } from "@/lib/departments/load";
import { cn } from "@/lib/utils/cn";
import { trainingLmsPaths, departmentHasTrainingLms } from "../lms/has-training-lms";
import { departmentHasSongwriting } from "../songwriting/has-songwriting";
import { peopleManagerAccess } from "../people-manager/_lib/access";
import { loadL10Department } from "./load-department";

export const metadata: Metadata = { title: "L10" };
export const dynamic = "force-dynamic";

const PLAIN_TAB_LABEL: Partial<Record<DepartmentTab, string>> = {
  okrs: "Goals",
  rocks: "Quarterly goals",
};

export default async function L10TeamsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { department } = await loadL10Department(slug, `/departments/${slug}/l10`);
  const supabase = await sessionClient();
  const [homeResult, servicesResult] = await Promise.all([
    loadDepartmentHomeForViewer(supabase, department.slug),
    loadServicesForViewer(supabase),
  ]);
  // The weekly meetings page already passed its access check; if the department
  // home can't be read again, fall back to the plain team list.
  if (homeResult.kind !== "ok") return <TeamPicker slug={department.slug} departmentName={department.name} />;
  const model = homeResult.data;
  const services = servicesResult.kind === "ok" ? servicesResult.data : [];
  const [hasSongwriting, peopleManager] = await Promise.all([
    departmentHasSongwriting(supabase, department.slug),
    peopleManagerAccess(supabase, model),
  ]);

  const keys = visibleTabs(model).filter((key) => key !== "services");
  const tabs = keys.map((key) => ({ key: key as string, label: tabLabel(key), href: tabHref(model.department.slug, key) }));
  const budgetAt = tabs.findIndex((item) => item.key === "budget");
  const l10Tab = { key: "l10", label: "L10", href: `/departments/${encodeURIComponent(model.department.slug)}/l10` };
  const shownTabs = budgetAt === -1 ? [...tabs, l10Tab] : [...tabs.slice(0, budgetAt), l10Tab, ...tabs.slice(budgetAt)];
  const canSeeDetail = model.access.canSeeDepartmentDetail;

  return (
    <div className="min-w-0 pb-10">
      <div className="border-b border-ink bg-white px-5 pb-4 pt-5 md:px-8 md:pb-5 md:pt-6">
        <p className="masthead-context">
          <Link href={`/departments/${encodeURIComponent(model.department.slug)}`} className="hover:underline">
            {model.department.name}
          </Link>
          {" · Weekly meetings"}
        </p>
        <h1 className="masthead-title">{model.department.name}</h1>
      </div>

      {canSeeDetail ? (
        <DepartmentServiceSwitcher
          departmentName={model.department.name}
          items={departmentServiceItems({
            slug: model.department.slug,
            servicesRun: model.servicesRun,
            services,
            hasSongwriting,
            hasTrainingLms: departmentHasTrainingLms(model.department.slug),
            trainingLmsHref: trainingLmsPaths(model.department.slug).home,
            peopleManager,
            hasL10Teams: false,
          })}
        />
      ) : null}

      {shownTabs.length > 0 ? (
        <nav aria-label={model.department.name} className="flex flex-wrap gap-1.5 border-b border-border bg-white px-5 py-2.5 md:px-8">
          {shownTabs.map((item) => {
            const on = item.key === "l10";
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

      {canSeeDetail ? <DepartmentCockpit model={model} hasL10Teams heading="Weekly meetings, at a glance" showMeetingLink={false} /> : null}

      <TeamPicker slug={department.slug} departmentName={department.name} />
    </div>
  );
}
