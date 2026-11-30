"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { OkrCycle, OkrKeyResult, OkrObjective, OkrStatus } from "@/types/okrs";
import s from "./dept-okrs.module.css";
import { CheckinDone, DeptCheckin } from "./dept-checkin";
import {
  BAR_ORDER,
  STATUS_TEXT,
  ago,
  checkinDue,
  checkinQueue,
  countByStatus,
  deptColourKey,
  deptKindLine,
  failureFromStatus,
  failureMessage,
  filterCounts,
  flattenKrs,
  freshness,
  lastDepartmentUpdate,
  matchesFilter,
  minutesLeft,
  orderObjectives,
  shortDate,
  splitObjectiveTitle,
  type BoardFilter,
  type BoardKr,
  type QueueGroup,
  type RunResult,
} from "./dept-model";
import { KeyResultDialog } from "./key-result-dialog";
import { KrSheet } from "./kr-sheet";
import { ObjectiveDialog } from "./objective-dialog";
import { Caret, Chevron, Dots, Plus, SearchGlyph, StatusIcon } from "./status-icon";

export interface DeptInfo {
  name: string;
  kind: "ministry" | "team";
  cluster: string | null;
  /** Leaders' short names, context only. Empty for OKR-only teams. */
  leaders: string[];
}

type Override = { status: OkrStatus; value: number | null; at: string };

/**
 * One department's OKRs: Direction A (the calm board) with Direction B (the
 * guided monthly check-in) launched from its nudge. The department is the
 * unit: no per-person owners, and every check-in is a department update.
 */
export function DeptOkrs({
  dept,
  cycle,
  cycles,
  objectives,
  canEdit,
  canEditOwner,
  ministryId,
  teamId,
  loadError,
  nowIso,
}: {
  dept: DeptInfo;
  cycle: OkrCycle;
  cycles: OkrCycle[];
  objectives: OkrObjective[];
  canEdit: boolean;
  canEditOwner: boolean;
  ministryId: string | null;
  teamId: string | null;
  loadError: boolean;
  nowIso: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const deptKey = deptColourKey(dept.kind === "ministry" ? dept.cluster : null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Our own posts show at once; the server's copy wins once refresh lands.
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const ordered = useMemo(() => {
    const base = orderObjectives(objectives);
    return base.map((o) => ({
      ...o,
      okr_key_results: o.okr_key_results.map((kr) => applyOverride(kr, overrides[kr.id])),
    }));
  }, [objectives, overrides]);
  const flat = useMemo(() => flattenKrs(ordered), [ordered]);
  const krs = useMemo(() => flat.map((f) => f.kr), [flat]);

  const [mode, setMode] = useState<"board" | "flow" | "done">("board");
  const [queue, setQueue] = useState<{ item: BoardKr; group: QueueGroup }[]>([]);
  const [run, setRun] = useState<RunResult[]>([]);
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(() => new Set(ordered[0] ? [ordered[0].id] : []));
  const [sheet, setSheet] = useState<{ krId: string; preset: OkrStatus | null } | null>(null);
  const [editingObjective, setEditingObjective] = useState<OkrObjective | "new" | null>(null);
  const [editingKr, setEditingKr] = useState<{ objectiveId: string; kr: OkrKeyResult | null } | null>(null);
  const [deletingObjective, setDeletingObjective] = useState<OkrObjective | null>(null);
  const [notesFor, setNotesFor] = useState<string | null>(null);

  const onPosted = useCallback(
    (krId: string, status: OkrStatus, value: number | null, at: string) => {
      setOverrides((o) => ({ ...o, [krId]: { status, value, at } }));
      router.refresh();
    },
    [router]
  );

  const toTop = () => rootRef.current?.scrollIntoView({ block: "start" });

  function startCheckin() {
    setQueue(checkinQueue(flat, now));
    setRun([]);
    setSheet(null);
    setMode("flow");
    toTop();
  }

  const counts = filterCounts(krs, now);
  const byStatus = countByStatus(krs);
  const lastUpdate = lastDepartmentUpdate(krs);
  const due = canEdit && checkinDue(krs, now);
  const filtering = filter !== "all" || query.trim() !== "";

  const sheetIndex = sheet ? flat.findIndex((f) => f.kr.id === sheet.krId) : -1;
  const sheetItem = sheetIndex >= 0 ? flat[sheetIndex] : null;

  async function deleteObjective(id: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/okrs/objectives/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) {
        setPageError(failureMessage(failureFromStatus(res.status), "that change"));
        return false;
      }
    } catch {
      setPageError(failureMessage("network", "that change"));
      return false;
    }
    router.refresh();
    return true;
  }
  const [pageError, setPageError] = useState<string | null>(null);

  if (mode === "flow") {
    return (
      <div ref={rootRef} className={s.root} data-dept={deptKey}>
        <div className={s.page}>
          <DeptCheckin
            queue={queue}
            deptName={dept.name}
            now={now}
            onPosted={onPosted}
            onFinish={(results) => {
              setRun(results);
              setMode(results.length > 0 ? "done" : "board");
              toTop();
            }}
          />
        </div>
      </div>
    );
  }

  if (mode === "done") {
    return (
      <div ref={rootRef} className={s.root} data-dept={deptKey}>
        <div className={s.page}>
          <CheckinDone
            results={run}
            deptName={dept.name}
            onBack={() => {
              setMode("board");
              router.refresh();
              toTop();
            }}
          />
        </div>
      </div>
    );
  }

  const krTotal = krs.length;
  const lastLabel = lastUpdate ? `Last ${dept.name} update ${shortDate(lastUpdate, now)}` : `No ${dept.name} update yet`;

  return (
    <div ref={rootRef} className={s.root} data-dept={deptKey}>
      <div className={s.page}>
        <nav className={`${s.crumb} ${s.rise}`} aria-label="Breadcrumb">
          <span>Operations</span>
          <span aria-hidden>/</span>
          <Link href={`/okrs?cycle=${encodeURIComponent(cycle.slug)}`}>OKRs</Link>
          <span aria-hidden>/</span>
          <span aria-current="page">{dept.name}</span>
        </nav>

        <header className={`${s.head} ${s.rise}`} style={{ ["--i" as string]: 1 }}>
          <div className={s.headMain}>
            <div className={s.dept}>
              <span className={s.dsw} aria-hidden />
              {deptKindLine(dept.kind, dept.cluster)}
            </div>
            <h1 className={s.title}>{dept.name}</h1>
            <p className={s.sub}>
              {loadError
                ? `${cycle.name} cycle`
                : `${ordered.length} objective${ordered.length === 1 ? "" : "s"} · ${krTotal} key result${krTotal === 1 ? "" : "s"} · ${cycle.name} cycle`}
            </p>
            {dept.leaders.length > 0 && (
              <p className={s.leaders}>
                {dept.leaders.length === 1 ? "Department leader" : "Department leaders"}{" "}
                <span className={s.lnames}>{dept.leaders.join(" · ")}</span>
              </p>
            )}
            {!cycle.is_current && <p className={s.readNote}>This cycle is closed, so it&rsquo;s read-only.</p>}
            {cycle.is_current && !canEditOwner && (
              <p className={s.readNote}>You can read {dept.name}&rsquo;s OKRs. Its leaders post the updates.</p>
            )}
          </div>
          <div className={s.headSide}>
            <CycleSelect
              cycles={cycles}
              active={cycle.slug}
              onPick={(slug) => {
                const next = new URLSearchParams(params?.toString() ?? "");
                next.set("cycle", slug);
                router.push(`${pathname}?${next.toString()}`);
              }}
            />
            {canEdit && (
              <button type="button" className={`${s.btn} ${s.btnInk} ${s.deskFlex}`} onClick={() => setEditingObjective("new")}>
                <Plus /> New objective
              </button>
            )}
          </div>
        </header>

        {pageError && (
          <p className={s.alert} role="alert">
            {pageError}
          </p>
        )}

        {loadError ? (
          <div className={`${s.emptyCard} ${s.errorCard}`} role="alert">
            <h2>{dept.name}&rsquo;s OKRs didn&rsquo;t load</h2>
            <p>This is on our side, not yours. Nothing has been lost. Try again in a moment.</p>
            <button type="button" className={`${s.btn} ${s.btnInk}`} onClick={() => router.refresh()}>
              Try again
            </button>
          </div>
        ) : ordered.length === 0 ? (
          <div className={s.emptyCard}>
            <h2>No objectives for {cycle.name} yet</h2>
            <p>
              {canEdit
                ? `Write ${dept.name}'s first objective and its key results. Updates then post as ${dept.name} department updates.`
                : `${dept.name}'s leaders haven't written objectives for this cycle yet.`}
            </p>
            {canEdit && (
              <button type="button" className={`${s.btn} ${s.btnInk}`} onClick={() => setEditingObjective("new")}>
                <Plus /> New objective
              </button>
            )}
          </div>
        ) : (
          <>
            <div className={`${s.cards} ${due || canEdit ? "" : s.cardsSolo}`}>
              <section className={`${s.card} ${s.health} ${s.rise}`} style={{ ["--i" as string]: 2 }} aria-label="Health">
                <div className={s.healthTop}>
                  <div className={`${s.big} ${s.num}`}>
                    {byStatus.complete} <small>of {krTotal} complete</small>
                  </div>
                  <span className={s.mono}>{lastLabel}</span>
                </div>
                <div className={`${s.bar} ${krTotal === 0 ? s.empty : ""}`} role="img" aria-label={barLabel(byStatus, krTotal)}>
                  {BAR_ORDER.map((st) =>
                    byStatus[st] > 0 ? <span key={st} className={`${s.seg} ${s[`s-${st}`]}`} style={{ flex: byStatus[st] }} /> : null
                  )}
                </div>
                <div className={s.legend}>
                  {BAR_ORDER.map((st) => (
                    <button
                      key={st}
                      type="button"
                      aria-pressed={filter === st}
                      onClick={() => setFilter(filter === st ? "all" : st)}
                      aria-label={`${STATUS_TEXT[st]}: ${byStatus[st]}. Show only these`}
                    >
                      <span className={s.lab}>
                        <span className={`${s.sw} ${s[`s-${st}`]}`} aria-hidden />
                        {STATUS_TEXT[st]}
                      </span>
                      <b className={s.num}>{byStatus[st]}</b>
                    </button>
                  ))}
                </div>
              </section>

              {canEdit && (
                <section
                  className={`${s.card} ${due ? s.due : s.calm} ${s.rise}`}
                  style={{ ["--i" as string]: 3 }}
                  aria-label={`${dept.name} monthly check-in`}
                >
                  <div className={s.eyebrow}>{dept.name} monthly check-in</div>
                  <h2 className={s.dueTitle}>{nudgeTitle(dept.name, lastUpdate, due, now)}</h2>
                  <p>{nudgeBody(counts.never, counts.due, krTotal, due)}</p>
                  <button type="button" className={s.btn} onClick={startCheckin}>
                    {due ? `Start ${dept.name} check-in →` : `Run a check-in anyway →`}
                  </button>
                </section>
              )}
            </div>

            <div className={`${s.toolbar} ${s.rise}`} style={{ ["--i" as string]: 4 }} role="group" aria-label="Filter key results">
              <FilterChip on={filter === "all"} onClick={() => setFilter("all")} label="All" n={counts.all} />
              <FilterChip on={filter === "stuck"} onClick={() => setFilter(filter === "stuck" ? "all" : "stuck")} label="Stuck" n={counts.stuck} dot="stuck" />
              <FilterChip on={filter === "never"} onClick={() => setFilter(filter === "never" ? "all" : "never")} label="Never updated" n={counts.never} />
              <FilterChip on={filter === "due"} onClick={() => setFilter(filter === "due" ? "all" : "due")} label="Due this month" n={counts.due} />
              <FilterChip on={filter === "complete"} onClick={() => setFilter(filter === "complete" ? "all" : "complete")} label="Complete" n={counts.complete} dot="complete" />
              <div className={s.search}>
                <SearchGlyph />
                <label className={s.srOnly} htmlFor="okr-search">
                  Search key results
                </label>
                <input
                  id="okr-search"
                  type="search"
                  className={s.searchInput}
                  placeholder="Search key results"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>

            <ObjectiveList
              ordered={ordered}
              flat={flat}
              filter={filter}
              query={query}
              filtering={filtering}
              now={now}
              open={open}
              canEdit={canEdit}
              notesFor={notesFor}
              onToggle={(id) =>
                setOpen((cur) => {
                  const next = new Set(cur);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onOpenKr={(krId, preset) => setSheet({ krId, preset })}
              onAddKr={(objectiveId) => setEditingKr({ objectiveId, kr: null })}
              onEditObjective={setEditingObjective}
              onDeleteObjective={setDeletingObjective}
              onEditNotes={setNotesFor}
              onClearFilters={() => {
                setFilter("all");
                setQuery("");
              }}
            />

            {canEdit && (
              <div className={s.phone} style={{ marginTop: 12 }}>
                <button type="button" className={s.link} onClick={() => setEditingObjective("new")}>
                  <Plus /> New objective
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {sheetItem && sheet && (
        <KrSheet
          item={sheetItem}
          deptName={dept.name}
          deptKey={deptKey}
          canEdit={canEdit}
          preset={sheet.preset}
          now={now}
          onClose={() => setSheet(null)}
          onPrev={sheetIndex > 0 ? () => setSheet({ krId: flat[sheetIndex - 1].kr.id, preset: null }) : undefined}
          onNext={sheetIndex < flat.length - 1 ? () => setSheet({ krId: flat[sheetIndex + 1].kr.id, preset: null }) : undefined}
          onPosted={onPosted}
          onEditKr={canEdit ? () => setEditingKr({ objectiveId: sheetItem.objectiveId, kr: sheetItem.kr }) : undefined}
        />
      )}

      {editingObjective !== null && (
        <ObjectiveDialog
          objective={editingObjective === "new" ? null : editingObjective}
          cycleId={cycle.id}
          ministryId={ministryId}
          teamId={teamId}
          onClose={() => setEditingObjective(null)}
        />
      )}

      {deletingObjective !== null && (
        <ConfirmDeleteDialog
          open
          onOpenChange={(o) => !o && setDeletingObjective(null)}
          title="Delete this objective?"
          itemName={deletingObjective.title}
          consequence={(() => {
            const n = deletingObjective.okr_key_results?.length ?? 0;
            return n > 0
              ? `Its ${n} key result${n === 1 ? "" : "s"} and all of their updates will be deleted with it. This can't be undone.`
              : "This can't be undone.";
          })()}
          confirmLabel="Delete objective"
          onConfirm={() => deleteObjective(deletingObjective.id)}
        />
      )}

      {editingKr !== null && (
        <KeyResultDialog objectiveId={editingKr.objectiveId} keyResult={editingKr.kr} onClose={() => setEditingKr(null)} />
      )}
    </div>
  );
}

function applyOverride(kr: OkrKeyResult, o: Override | undefined): OkrKeyResult {
  if (!o) return kr;
  if (kr.last_checkin_at && Date.parse(kr.last_checkin_at) > Date.parse(o.at)) return kr;
  return {
    ...kr,
    current_status: o.status,
    current_value: o.value ?? kr.current_value,
    last_checkin_at: o.at,
  };
}

function barLabel(by: Record<OkrStatus, number>, total: number) {
  if (total === 0) return "No key results yet";
  return BAR_ORDER.map((st) => `${by[st]} ${STATUS_TEXT[st].toLowerCase()}`).join(", ");
}

function nudgeTitle(name: string, last: string | null, due: boolean, now: Date) {
  if (!last) return `${name} hasn’t posted a department update yet`;
  if (due && freshness(last, now) === "stale") return `${name}’s last department update was ${ago(last, now)}`;
  if (due) return `Some of ${name}’s key results need an update`;
  return `${name} is up to date`;
}

function nudgeBody(never: number, dueCount: number, total: number, due: boolean) {
  const mins = minutesLeft(total);
  if (!due) return `Every key result has an update from the last month. A check-in still takes about ${mins} minute${mins === 1 ? "" : "s"}.`;
  const lead =
    never > 0
      ? `${never} key result${never === 1 ? " has" : "s have"} never had an update.`
      : `${dueCount} key result${dueCount === 1 ? " hasn't" : "s haven't"} had an update this month.`;
  return `${lead} Walk through them together as a team, one at a time. It takes about ${mins} minute${mins === 1 ? "" : "s"}.`;
}

function FilterChip({ on, onClick, label, n, dot }: { on: boolean; onClick: () => void; label: string; n: number; dot?: OkrStatus }) {
  return (
    <button type="button" className={s.chip} aria-pressed={on} onClick={onClick}>
      {dot && <span className={`${s.dot} ${s[`s-${dot}`]}`} aria-hidden />}
      {label} <span className={`${s.chipN} ${s.num}`}>{n}</span>
    </button>
  );
}

function CycleSelect({ cycles, active, onPick }: { cycles: OkrCycle[]; active: string; onPick: (slug: string) => void }) {
  if (cycles.length <= 1) return null;
  return (
    <span className={s.cycleWrap}>
      <label className={s.srOnly} htmlFor="okr-cycle">
        Cycle
      </label>
      <select id="okr-cycle" className={s.cycleSel} value={active} onChange={(e) => onPick(e.target.value)}>
        {cycles.map((c) => (
          <option key={c.id} value={c.slug}>
            {c.name}
            {c.is_current ? "" : " (closed)"}
          </option>
        ))}
      </select>
      <Chevron />
    </span>
  );
}

function ObjectiveList({
  ordered,
  flat,
  filter,
  query,
  filtering,
  now,
  open,
  canEdit,
  notesFor,
  onToggle,
  onOpenKr,
  onAddKr,
  onEditObjective,
  onDeleteObjective,
  onEditNotes,
  onClearFilters,
}: {
  ordered: OkrObjective[];
  flat: BoardKr[];
  filter: BoardFilter;
  query: string;
  filtering: boolean;
  now: Date;
  open: Set<string>;
  canEdit: boolean;
  notesFor: string | null;
  onToggle: (id: string) => void;
  onOpenKr: (krId: string, preset: OkrStatus | null) => void;
  onAddKr: (objectiveId: string) => void;
  onEditObjective: (o: OkrObjective) => void;
  onDeleteObjective: (o: OkrObjective) => void;
  onEditNotes: (id: string | null) => void;
  onClearFilters: () => void;
}) {
  const shown = ordered
    .map((o, oi) => {
      const items = flat.filter((f) => f.objectiveIndex === oi);
      const visible = items.filter((f) => matchesFilter(f.kr, filter, query, now, f.code));
      return { o, oi, items, visible };
    })
    .filter((x) => !filtering || x.visible.length > 0);

  if (shown.length === 0) {
    return (
      <div className={s.emptyCard} role="status">
        <h2>No key results match</h2>
        <p>Nothing here fits that filter{query.trim() ? " and search" : ""}.</p>
        <button type="button" className={`${s.btn} ${s.btnGhost}`} onClick={onClearFilters}>
          Show all key results
        </button>
      </div>
    );
  }

  return (
    <div className={s.objs}>
      {shown.map(({ o, oi, items, visible }, i) => {
        // A filter opens every objective with a match, so results are never hidden behind a fold.
        const isOpen = filtering || open.has(o.id);
        const { short, statement } = splitObjectiveTitle(o.title, o.description);
        const done = items.filter((f) => f.kr.current_status === "complete").length;
        const stuck = items.filter((f) => f.kr.current_status === "stuck").length;
        const never = items.filter((f) => !f.kr.last_checkin_at).length;
        const bodyId = `obj-${o.id}`;
        const meta = (
          <span className={s.objMeta}>
            <span className={s.mini} aria-hidden>
              {items.map((f) => (
                <span key={f.kr.id} className={s[`s-${f.kr.current_status}`]} />
              ))}
            </span>
            <span className={s.objC}>
              <b className={s.num}>{done}</b> of {items.length} done
            </span>
            {stuck > 0 && <span className={s.flag}>{stuck} stuck</span>}
          </span>
        );
        return (
          <article key={o.id} className={`${s.obj} ${isOpen ? s.objOpen : ""} ${s.rise}`} style={{ ["--i" as string]: 5 + i }}>
            <button
              type="button"
              className={s.objH}
              aria-expanded={isOpen}
              aria-controls={bodyId}
              onClick={() => onToggle(o.id)}
            >
              <span className={s.objN}>{oi + 1}</span>
              <span style={{ minWidth: 0 }}>
                <span className={s.objT}>{short}</span>
                {statement && <span className={s.objD}>{statement}</span>}
                <span className={s.phone} style={{ display: "block" }}>
                  {meta}
                </span>
              </span>
              <span className={s.desk}>{meta}</span>
              <span className={s.chev}>
                <Chevron />
              </span>
            </button>

            {!isOpen && never > 0 && (
              <p className={`${s.objHint} ${s.phone}`}>
                {never} never updated · tap to open
              </p>
            )}

            {isOpen && (
              <div id={bodyId}>
                {notesFor === o.id ? (
                  <ObjectiveNotesEditor objective={o} onDone={() => onEditNotes(null)} />
                ) : (
                  o.notes && <p className={s.objNotes}>{o.notes}</p>
                )}
                {items.length > 0 && (
                  <div className={s.krhead} aria-hidden>
                    <span />
                    <span className={s.eyebrow}>Key result</span>
                    <span className={s.eyebrow}>Status</span>
                    <span className={s.eyebrow}>Updated</span>
                    <span />
                  </div>
                )}
                <div className={s.krs}>
                  {items.length === 0 ? (
                    <p className={s.krEmpty}>No key results written for this objective yet.</p>
                  ) : (
                    visible.map((f) => <KrRow key={f.kr.id} f={f} now={now} canEdit={canEdit} onOpen={onOpenKr} />)
                  )}
                </div>
                {canEdit && (
                  <div className={s.objF}>
                    <button type="button" className={s.link} onClick={() => onAddKr(o.id)}>
                      <Plus /> Add key result
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className={s.more} aria-label={`More for objective ${oi + 1}`}>
                          <Dots />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onEditObjective(o)}>Edit objective</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => onEditNotes(o.id)}>
                          {o.notes ? "Edit notes" : "Add notes"}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-destructive" onSelect={() => onDeleteObjective(o)}>
                          Delete objective
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function KrRow({
  f,
  now,
  canEdit,
  onOpen,
}: {
  f: BoardKr;
  now: Date;
  canEdit: boolean;
  onOpen: (krId: string, preset: OkrStatus | null) => void;
}) {
  const { kr } = f;
  const fr = freshness(kr.last_checkin_at, now);
  const recency =
    fr === "never" ? (
      <span className={s.never}>Never updated</span>
    ) : (
      <span className={fr === "stale" ? s.stale : undefined}>{ago(kr.last_checkin_at as string, now)}</span>
    );
  const pill = (
    <button
      type="button"
      className={`${s.pill} ${s[`p-${kr.current_status}`]}`}
      onClick={() => onOpen(kr.id, null)}
      aria-label={`${STATUS_TEXT[kr.current_status]}. ${canEdit ? "Post an update" : "See updates"} for ${f.code}`}
    >
      {STATUS_TEXT[kr.current_status]}
      <Caret />
    </button>
  );
  return (
    <div className={s.kr}>
      <span className={s.sicon}>
        <StatusIcon status={kr.current_status} />
      </span>
      <span style={{ minWidth: 0 }}>
        <button type="button" className={s.krOpen} onClick={() => onOpen(kr.id, null)}>
          <span className={s.krTxt}>
            <span className={s.krCode}>{f.code}</span>
            {kr.description}
          </span>
          <span className={s.srOnly}>
            . {STATUS_TEXT[kr.current_status]},{" "}
            {fr === "never" ? "never updated" : `updated ${ago(kr.last_checkin_at as string, now)}`}
          </span>
        </button>
        <span className={`${s.krMeta} ${s.phone}`}>
          {pill}
          {recency}
        </span>
      </span>
      <span className={s.colStatus}>{pill}</span>
      <span className={s.colUpd}>
        {fr === "never" ? "Never" : <span className={fr === "stale" ? s.stale : undefined}>{ago(kr.last_checkin_at as string, now, true)}</span>}
      </span>
      <span className={s.krAct}>
        {canEdit && (
          <button type="button" className={s.ci} onClick={() => onOpen(kr.id, null)} aria-label={`Check in on ${f.code}`}>
            Check in
          </button>
        )}
      </span>
    </div>
  );
}

function ObjectiveNotesEditor({ objective, onDone }: { objective: OkrObjective; onDone: () => void }) {
  const router = useRouter();
  const [notes, setNotes] = useState(objective.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/okrs/objectives/${encodeURIComponent(objective.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: notes.trim() || null }),
      });
      if (!res.ok) {
        setErr(failureMessage(failureFromStatus(res.status), "those notes"));
        setSaving(false);
        return;
      }
    } catch {
      setErr(failureMessage("network", "those notes"));
      setSaving(false);
      return;
    }
    setSaving(false);
    router.refresh();
    onDone();
  }

  return (
    <div className={s.objNotes} style={{ whiteSpace: "normal" }}>
      <label className={s.srOnly} htmlFor={`notes-${objective.id}`}>
        Notes for this objective
      </label>
      <textarea
        id={`notes-${objective.id}`}
        className={s.note}
        value={notes}
        autoFocus
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Context for this objective as a whole."
      />
      {err && (
        <p className={s.alert} role="alert">
          {err}
        </p>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button type="button" className={`${s.btn} ${s.btnInk}`} onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save notes"}
        </button>
        <button type="button" className={`${s.btn} ${s.btnGhost}`} onClick={onDone} disabled={saving}>
          Cancel
        </button>
      </div>
    </div>
  );
}
