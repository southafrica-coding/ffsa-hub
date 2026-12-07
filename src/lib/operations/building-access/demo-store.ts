// OPS Building Access: the demo store. Changes a Snapshot in memory only.
// Nothing here can reach the database: it has no client to reach it with.

import { demoModeAllowed } from "./demo";
import { HOLDS_A_PLACE, settledStatus } from "./rules";
import type { AccessStore, NewMember, Signature, StoreResult, World } from "./store";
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
    members[i] = { ...next, status: settledStatus(next) };
    this.state = { ...this.state, members };
    return { ok: true, id };
  }

  async load(): Promise<World> {
    const { groups, members, alarmLog, lockups, areas } = this.state;
    return { groups, members, alarmLog, lockups, areas };
  }

  async insertMember(row: NewMember): Promise<StoreResult> {
    // Same cap rule as 486's trigger.
    const group = this.state.groups.find((g) => g.id === row.groupId);
    if (!group) return { ok: false, error: "Not found", code: "not_found" };
    const used = this.state.members.filter((m) => m.groupId === group.id && HOLDS_A_PLACE.includes(m.status)).length;
    if (group.cap !== null && used >= group.cap) return { ok: false, error: "This group is full", code: "cap_reached" };
    const id = nextId("m");
    const m: AccessMember = {
      ...row,
      id,
      requestedAt: this.iso(),
      signedAt: null,
      signedName: null,
      conditionsVersion: null,
      walkthroughAt: null,
      walkthroughByName: null,
      faceEnrolledAt: null,
      faceEnrolledByName: null,
      revokedAt: null,
      revokedReason: null,
    };
    this.state = { ...this.state, members: [...this.state.members, m] };
    return { ok: true, id };
  }

  async decide(id: string, to: "approved" | "declined", byName: string) {
    return this.patch(id, (m) => (m.status !== "pending" ? null : { ...m, status: to, decidedAt: this.iso(), decidedByName: byName }));
  }

  async revoke(id: string, reason: AccessMember["revokedReason"]) {
    return this.patch(id, (m) =>
      m.status === "revoked" || m.status === "declined" ? null : { ...m, status: "revoked", revokedAt: this.iso(), revokedReason: reason }
    );
  }

  async sign(id: string, sig: Signature) {
    return this.patch(id, (m) => ({ ...m, signedAt: this.iso(), signedName: sig.typedSignature, conditionsVersion: sig.version }));
  }

  async tickWalkthrough(id: string, byName: string) {
    return this.patch(id, (m) => ({ ...m, walkthroughAt: this.iso(), walkthroughByName: byName }));
  }

  async markFace(id: string, byName: string) {
    return this.patch(id, (m) => ({ ...m, faceEnrolledAt: this.iso(), faceEnrolledByName: byName }));
  }

  async setCap(groupId: string, cap: number): Promise<StoreResult> {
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

  async logAlarm(entry: Omit<AlarmLogEntry, "id" | "at">): Promise<StoreResult> {
    const row: AlarmLogEntry = { ...entry, id: nextId("l"), at: this.iso() };
    this.state = { ...this.state, alarmLog: [row, ...this.state.alarmLog].slice(0, 200) };
    return { ok: true, id: row.id };
  }

  async setAreaState(area: number, state: AlarmAreaState["state"]) {
    this.state = { ...this.state, areas: this.state.areas.map((a) => (a.area === area ? { ...a, state } : a)) };
  }

  async insertLockup(row: Omit<FailedLockup, "id" | "recordedAt">): Promise<StoreResult> {
    const full: FailedLockup = { ...row, id: nextId("f"), recordedAt: this.iso() };
    this.state = { ...this.state, lockups: [full, ...this.state.lockups] };
    return { ok: true, id: full.id };
  }
}
