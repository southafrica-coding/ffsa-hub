"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import { ConfirmAccessDialog } from "@/components/confirm-access-dialog";
import {
  missioRolesClient,
  missioRolesErrorCode,
  MISSIO_ROLES_ERROR_COPY,
  type MissioRolesClient,
} from "@/lib/missio/access-roles/client";
import {
  EDITABLE_MISSIO_ROLES,
  isEditableMissioRole,
  type EditableMissioRole,
  type MissioRole,
  type MissioRolesErrorCode,
  type MissioRolesList,
} from "@/lib/missio/access-roles/types";
import { holdsMissioOpenerRole } from "@/lib/auth/post-login";

/**
 * What each Missio role opens, in plain words. Traced to the gates in
 * src/components/missio/access.ts, src/lib/missio/* and migrations 329/338;
 * keep them in step when a gate changes.
 */
export const MISSIO_ROLE_COPY: Record<MissioRole, { label: string; opens: string }> = {
  pastor: {
    label: "Pastor",
    opens: "Everything in Missio: people, follow-up, house churches, care, Sundays, volunteers, calendar, finance and WhatsApp.",
  },
  coach: {
    label: "Coach",
    opens: "Sees the houses they coach and can change roles and end memberships there. Also Care and Sundays.",
  },
  house_church_leader: {
    label: "House church leader",
    opens: "Sees the house they lead or co-lead. Also Care and Sundays.",
  },
  team_leader: {
    label: "Team leader",
    opens: "Sundays only: the Sundays overview and the roster for their teams. Nothing else in Missio.",
  },
  admin: {
    label: "Admin",
    opens: "Doesn’t open any Missio page on its own.",
  },
  finance: {
    label: "Finance",
    opens: "Doesn’t open any Missio page on its own. Finance pages are pastor-only.",
  },
};

const DISPLAY_ORDER: MissioRole[] = ["pastor", "admin", "finance", "coach", "house_church_leader", "team_leader"];

type Load =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "failed"; code: MissioRolesErrorCode }
  | { kind: "ready"; list: MissioRolesList };

type Pending = { kind: "add" | "remove"; role: EditableMissioRole } | null;

const heading = {
  fontFamily: "var(--font-condensed)",
  fontWeight: 900,
  textTransform: "uppercase",
  fontSize: "1rem",
  letterSpacing: "0.07em",
  color: "var(--text-primary)",
  marginBottom: "4px",
} as const;

// Buttons get the mono uppercase face globally; the add list reads as body text.
const bodyFont = {
  fontFamily: "var(--font-roboto, 'Roboto', sans-serif)",
  textTransform: "none",
  letterSpacing: "normal",
} as const;

const quiet = { fontSize: "13px", color: "var(--text-secondary)" } as const;

export function MissioAccess({
  userId,
  personName = "this person",
  isSelf = false,
  client = missioRolesClient,
}: {
  userId: string;
  personName?: string;
  /** The viewer is looking at their own account: read-only (the API refuses self_edit). */
  isSelf?: boolean;
  client?: MissioRolesClient;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await client.list(userId);
      setLoad({ kind: "ready", list });
    } catch (error) {
      const code = missioRolesErrorCode(error);
      setLoad(code === "unavailable" ? { kind: "unavailable" } : { kind: "failed", code });
    }
  }, [client, userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function confirmPending() {
    if (!pending) return;
    const { kind, role } = pending;
    const label = MISSIO_ROLE_COPY[role].label;
    setBusy(true);
    try {
      if (kind === "add") await client.grant(userId, role);
      else await client.revoke(userId, role);
      toast.success(kind === "add" ? `Added “${label}” to ${personName}` : `Removed “${label}” from ${personName}`);
    } catch (error) {
      toast.error(MISSIO_ROLES_ERROR_COPY[missioRolesErrorCode(error)]);
    } finally {
      setBusy(false);
      setPending(null);
      setAdding(false);
    }
    await refresh();
  }

  const canEdit = !isSelf;

  return (
    <div
      data-testid="missio-access"
      style={{ background: "var(--surface-1)", border: "1px solid var(--rule)", padding: "20px" }}
    >
      <p style={heading}>Missio access</p>
      <p style={{ fontSize: "13px", color: "var(--text-muted)", marginBottom: "14px" }}>
        Roles inside the Missio church workspace. Separate from job titles — an FFSA admin role doesn’t open Missio.
      </p>

      {load.kind === "loading" && (
        <p style={quiet} data-state="loading">
          Checking Missio access…
        </p>
      )}

      {load.kind === "unavailable" && (
        <p style={quiet} data-state="unavailable">
          {MISSIO_ROLES_ERROR_COPY.unavailable}
        </p>
      )}

      {load.kind === "failed" && (
        <div data-state="failed">
          <p style={quiet} role="alert">
            {load.code === "server_error" ? "Missio access didn’t load." : MISSIO_ROLES_ERROR_COPY[load.code]}
          </p>
          {load.code !== "forbidden" && load.code !== "user_not_found" && (
            <button
              type="button"
              onClick={() => {
                setLoad({ kind: "loading" });
                void refresh();
              }}
              style={{
                marginTop: "10px",
                minHeight: "44px",
                border: "1px solid var(--rule-strong)",
                background: "transparent",
                color: "var(--text-primary)",
                padding: "0 12px",
                fontSize: "10px",
                cursor: "pointer",
              }}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {load.kind === "ready" && (
        <Ready
          list={load.list}
          personName={personName}
          canEdit={canEdit}
          busy={busy}
          adding={adding}
          onToggleAdd={() => setAdding((open) => !open)}
          onPick={(role) => setPending({ kind: "add", role })}
          onRemove={(role) => setPending({ kind: "remove", role })}
        />
      )}

      {isSelf && load.kind === "ready" && (
        <p style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: "14px" }}>
          {MISSIO_ROLES_ERROR_COPY.self_edit}
        </p>
      )}

      {pending && (
        <ConfirmAccessDialog
          open
          title={
            pending.kind === "add"
              ? `Add the Missio role “${MISSIO_ROLE_COPY[pending.role].label}” to ${personName}?`
              : `Remove the Missio role “${MISSIO_ROLE_COPY[pending.role].label}” from ${personName}?`
          }
          confirmLabel={pending.kind === "add" ? "Add role" : "Remove role"}
          destructive={pending.kind === "remove"}
          busy={busy}
          onConfirm={confirmPending}
          onCancel={() => setPending(null)}
        >
          <p>
            {pending.kind === "add"
              ? `${personName} gets: ${MISSIO_ROLE_COPY[pending.role].opens}`
              : `${personName} loses whatever this role opens in Missio that none of their other Missio roles also give.`}
          </p>
          {pending.kind === "remove" && load.kind === "ready" && isLastOpener(load.list, pending.role) && (
            <p>This is their only Missio role that opens Missio, so they won’t be able to open it.</p>
          )}
        </ConfirmAccessDialog>
      )}
    </div>
  );
}

function isLastOpener(list: MissioRolesList, removing: MissioRole): boolean {
  const left = list.roles.map((grant) => grant.role).filter((role) => role !== removing);
  return holdsMissioOpenerRole([removing]) && !holdsMissioOpenerRole(left);
}

function Ready({
  list,
  personName,
  canEdit,
  busy,
  adding,
  onToggleAdd,
  onPick,
  onRemove,
}: {
  list: MissioRolesList;
  personName: string;
  canEdit: boolean;
  busy: boolean;
  adding: boolean;
  onToggleAdd: () => void;
  onPick: (role: EditableMissioRole) => void;
  onRemove: (role: EditableMissioRole) => void;
}) {
  const held = new Set(list.roles.map((grant) => grant.role));
  const rows = DISPLAY_ORDER.filter((role) => held.has(role));
  const options = EDITABLE_MISSIO_ROLES.filter((role) => !held.has(role));
  const showHint = !list.hasFfsaStaffRole && holdsMissioOpenerRole([...held]);

  return (
    <>
      {rows.length === 0 ? (
        <p style={quiet} data-state="empty">
          No Missio roles yet. {personName} can’t open Missio.
        </p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, borderTop: "1px solid var(--rule)" }}>
          {rows.map((role, index) => {
            const copy = MISSIO_ROLE_COPY[role];
            const editable = isEditableMissioRole(role);
            return (
              <li
                key={role}
                data-role={role}
                className="flex items-start justify-between gap-3"
                style={{ padding: "12px 0", borderTop: index === 0 ? undefined : "1px solid var(--rule)" }}
              >
                <div className="min-w-0">
                  <p style={{ fontSize: "14px", fontWeight: 500, color: "var(--text-primary)" }}>{copy.label}</p>
                  <p style={{ fontSize: "13px", color: "var(--text-muted)", marginTop: "2px" }}>{copy.opens}</p>
                  {!editable && (
                    <p className="mono-label" style={{ marginTop: "6px" }}>
                      Can’t be changed here
                    </p>
                  )}
                </div>
                {editable && canEdit && (
                  <button
                    type="button"
                    onClick={() => onRemove(role)}
                    disabled={busy}
                    aria-label={`Remove ${copy.label}`}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5"
                    style={{
                      minHeight: "44px",
                      minWidth: "44px",
                      border: "1px solid var(--rule-strong)",
                      background: "transparent",
                      color: "var(--text-secondary)",
                      padding: "0 12px",
                      fontSize: "10px",
                      cursor: busy ? "not-allowed" : "pointer",
                    }}
                  >
                    <X className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Remove</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canEdit && (
        <div style={{ marginTop: "12px" }}>
          <button
            type="button"
            onClick={onToggleAdd}
            disabled={busy || options.length === 0}
            aria-expanded={adding}
            aria-controls="missio-access-add"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              minHeight: "44px",
              border: "1px dashed var(--rule-strong)",
              background: "transparent",
              color: "var(--text-tertiary)",
              padding: "5px 10px",
              fontSize: "13px",
              cursor: options.length === 0 ? "not-allowed" : "pointer",
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Add Missio role
          </button>
          {adding && options.length > 0 && (
            <div
              id="missio-access-add"
              style={{
                marginTop: "8px",
                width: "100%",
                background: "var(--surface-2)",
                border: "1px solid var(--rule-strong)",
                padding: "4px",
              }}
            >
              {options.map((role) => (
                <button
                  key={role}
                  type="button"
                  data-add-role={role}
                  onClick={() => onPick(role)}
                  disabled={busy}
                  className="normal-case tracking-normal"
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    padding: "9px 10px",
                    minHeight: "44px",
                    background: "transparent",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ ...bodyFont, display: "block", fontSize: "13px", fontWeight: 500, color: "var(--text-primary)" }}>
                    {MISSIO_ROLE_COPY[role].label}
                  </span>
                  <span style={{ ...bodyFont, display: "block", fontSize: "12px", fontWeight: 400, color: "var(--text-secondary)", marginTop: "1px" }}>
                    {MISSIO_ROLE_COPY[role].opens}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showHint && (
        <p
          data-testid="missio-no-staff-hint"
          className="mt-4"
          style={{
            borderLeft: "2px solid var(--ink)",
            background: "var(--surface-2)",
            padding: "12px 16px",
            fontSize: "13px",
            lineHeight: 1.55,
            color: "var(--text-secondary)",
          }}
        >
          <span className="mono-label" style={{ display: "block", marginBottom: "4px" }}>
            No FFSA staff role
          </span>
          {personName} has Missio access but no FFSA staff role. They’ll land on Missio when they sign in, and can
          switch to their FFSA profile from there.
        </p>
      )}
    </>
  );
}
