// OPS Building Access: the demo store. Changes a Snapshot in memory only.
// Nothing here can reach the database: it has no client to reach it with.

import { demoHoldsFaceEnrol, demoHoldsWalkthroughSignoff, demoModeAllowed, demoUserIdForEmail } from "./demo";
import { HOLDS_A_PLACE, settledStatus } from "./rules";
import type { AccessStore, Actor, AlarmLogInput, NewMember, OlarmSlot, Signature, StoreResult, World } from "./store";
import type { AccessMember, AlarmAreaState, AlarmLogEntry, FailedLockup, Snapshot } from "./types";

let seq = 0;
const nextId = (p: string) => `demo-${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export class DemoStore implements AccessStore {
  readonly mode = "demo" as const;
  constructor(
    public state: Snapshot,
    private now: () => Date = () => new Date(),
    env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
  ) {
    if (!demoModeAllowed(env)) throw new Error("Demo mode is never available on production");
  }

  private iso() {
    return this.now().toISOString();
  }

  private patch(id: string, fn: (m: AccessMember) => AccessMember | null): StoreResult {
    const i = this.state.members.findIndex((m) => m.id === id);
    if (i < 0) return { ok: false, error: "Not found", code: "not_found" };
    const next = fn(this.state.members[i]);
    if (!next) return { ok: false, error: "Someone already changed this", code: "conflict" };
    const members = [...this.state.members];
    const withFlag = { ...next, personHoldsFaceEnrol: demoHoldsFaceEnrol(next.userId), personHoldsWalkthroughSignoff: demoHoldsWalkthroughSignoff(next.userId) };
    members[i] = { ...withFlag, status: settledStatus(withFlag) };
    this.state = { ...this.state, members };
    return { ok: true, id };
  }

  async load(): Promise<World> {
    const { groups, members, alarmLog, lockups, areas } = this.state;
    return { groups, members, alarmLog, lockups, areas };
  }

  async insertMember(row: NewMember): Promise<StoreResult> {
    // Same no-self-nomination rule as 486's guard.
    if (row.userId && row.userId === row.sponsorId) return { ok: false, error: "No self-nomination", code: "denied" };
    if (row.requestType === "school_leader_self") {
      // As 486: only into a group that allows it, for yourself, no sponsor, always pending.
      const g = this.state.groups.find((x) => x.id === row.groupId);
      if (!g?.selfRequestAllowed || !row.userId || row.sponsorId || row.status !== "pending") return { ok: false, error: "Not allowed", code: "denied" };
    }
    // As 486's one-live-row-per-person-per-group index.
    if (row.userId && this.state.members.some((m) => m.groupId === row.groupId && m.userId === row.userId && HOLDS_A_PLACE.includes(m.status))) {
      return { ok: false, error: "Already on the list", code: "conflict" };
    }
    // Same cap rule as 486's trigger.
    const group = this.state.groups.find((g) => g.id === row.groupId);
    if (!group) return { ok: false, error: "Not found", code: "not_found" };
    const used = this.state.members.filter((m) => m.groupId === group.id && HOLDS_A_PLACE.includes(m.status)).length;
    if (group.cap !== null && used >= group.cap) return { ok: false, error: "This group is full", code: "cap_reached" };
    const id = nextId("m");
    const m: AccessMember = {
      ...row,
      id,
      personHoldsFaceEnrol: demoHoldsFaceEnrol(row.userId),
      personHoldsWalkthroughSignoff: demoHoldsWalkthroughSignoff(row.userId),
      requestedAt: this.iso(),
      signedAt: null,
      signedName: null,
      conditionsVersion: null,
      walkthroughAt: null,
      walkthroughByName: null,
      walkthroughById: null,
      faceEnrolledAt: null,
      faceEnrolledByName: null,
      faceEnrolledById: null,
      reinstatedAt: null,
      revokedAt: null,
      revokedReason: null,
    };
    this.state = { ...this.state, members: [...this.state.members, m] };
    return { ok: true, id };
  }

  async decide(id: string, to: "approved" | "declined", actor: Actor) {
    const me = actor.userId;
    const byName = actor.name;
    const m = this.state.members.find((x) => x.id === id);
    // Same no-self-decide rule as 486's guard.
    if (m && (m.userId === me || m.sponsorId === me)) return { ok: false as const, error: "No self-decide", code: "denied" as const };
    return this.patch(id, (x) => (x.status !== "pending" ? null : { ...x, status: to, decidedAt: this.iso(), decidedByName: byName }));
  }

  async revoke(id: string, reason: AccessMember["revokedReason"]) {
    return this.patch(id, (m) =>
      m.status === "revoked" || m.status === "declined" ? null : { ...m, status: "revoked", revokedAt: this.iso(), revokedReason: reason }
    );
  }

  // As 486's RPCs: unlinked rows can't be onboarded; walkthrough sign-off and face enrol are checked per step.
  async sign(id: string, sig: Signature) {
    return this.patch(id, (m) => (!m.userId ? null : { ...m, signedAt: this.iso(), signedName: sig.typedSignature, conditionsVersion: sig.version }));
  }

  async tickWalkthrough(id: string, actor: Actor) {
    // As 486 (r6): walkthrough sign-off holders only, for anyone, their own included.
    if (!actor.canSignOffWalkthrough) return { ok: false as const, error: "Walkthrough sign-off only", code: "denied" as const };
    return this.patch(id, (m) => {
      if (!m.userId) return null;
      return { ...m, walkthroughAt: this.iso(), walkthroughByName: actor.name, walkthroughById: actor.userId };
    });
  }

  async markFace(id: string, actor: Actor) {
    if (!actor.canEnrolFace) return { ok: false as const, error: "Face enroller only", code: "denied" as const };
    return this.patch(id, (m) => {
      if (!m.userId) return null;
      // As 486: a face enroller may enrol anyone's face, their own included.
      return { ...m, faceEnrolledAt: this.iso(), faceEnrolledByName: actor.name, faceEnrolledById: actor.userId };
    });
  }

  async findUserIdByEmail(email: string): Promise<string | null> {
    return demoUserIdForEmail(email);
  }

  /** As 486: only while unlinked and unstamped, never to yourself or the sponsor. */
  async linkUser(id: string, userId: string, actor: Actor): Promise<StoreResult> {
    const me = actor.userId;
    return this.patch(id, (m) =>
      m.userId || m.signedAt || m.walkthroughAt || m.faceEnrolledAt || userId === me || userId === m.sponsorId ? null : { ...m, userId }
    );
  }

  async setCap(groupId: string, cap: number | null): Promise<StoreResult> {
    if (!this.state.groups.some((g) => g.id === groupId)) return { ok: false, error: "Not found", code: "not_found" };
    this.state = { ...this.state, groups: this.state.groups.map((g) => (g.id === groupId ? { ...g, cap } : g)) };
    return { ok: true, id: groupId };
  }

  async setSeasonEnd(id: string, seasonEnd: string | null) {
    return this.patch(id, (m) => ({ ...m, seasonEnd }));
  }

  /** Demo has no database: the shared rule in service.ts is the check. */
  async alarmAllowedOnServer() {
    return true;
  }

  /** The acting viewer, as the RPC does. */
  async logAlarm(entry: AlarmLogInput, actor: Actor): Promise<StoreResult> {
    const row: AlarmLogEntry = {
      command: entry.command,
      area: entry.area,
      result: entry.result,
      detail: entry.detail,
      olarmStatus: entry.olarmStatus ?? null,
      stateAfter: entry.stateAfter ?? null,
      actorName: actor.name,
      mock: entry.mock ?? true,
      id: nextId("l"),
      at: this.iso(),
    };
    this.state = { ...this.state, alarmLog: [row, ...this.state.alarmLog].slice(0, 200) };
    return { ok: true, id: row.id };
  }

  /** The demo makes no Olarm call, so there is nothing to throttle. */
  async claimOlarmSlot(_kind?: "action" | "read"): Promise<OlarmSlot> {
    void _kind;
    return { ok: true };
  }

  async setAreaState(area: number, state: AlarmAreaState["state"]) {
    this.state = { ...this.state, areas: this.state.areas.map((a) => (a.area === area ? { ...a, state, updatedAt: this.iso() } : a)) };
  }

  async insertLockup(row: Omit<FailedLockup, "id" | "recordedAt">): Promise<StoreResult> {
    const full: FailedLockup = { ...row, id: nextId("f"), recordedAt: this.iso() };
    this.state = { ...this.state, lockups: [full, ...this.state.lockups] };
    return { ok: true, id: full.id };
  }
}
