/** @vitest-environment happy-dom */
import { act, useEffect, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HULC_AGREEMENT_VERSION, HULC_ERROR_CODES, hulcApiBase } from "@/lib/hulc/contract";
import { useHulcAccess } from "./access";
import {
  HULC_AGREEMENT_API,
  agreementWording,
  createAgreementClient,
  withAgreementRequired,
  type AgreementAccept,
  type AgreementClient,
  type AgreementStatus,
} from "./agreement";
import { AgreementGate } from "./agreement-gate";
import { AGREEMENT, AGREEMENT_WORDING } from "./copy";
import { HULC_CLIENT_CODES, hulcErrorMessage } from "./errors";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let roots: Root[] = [];
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

function render(node: ReactNode) {
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  const root = createRoot(mount);
  roots.push(root);
  act(() => root.render(node));
  return mount;
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const KNOWN = HULC_AGREEMENT_VERSION;

const status = (accepted: boolean, version: string = KNOWN, required = true): AgreementStatus => ({ kind: "ok", accepted, version, required });

/** A fake client: GET answers in order (the last repeats); POST answers in order. */
function fakeClient(gets: AgreementStatus[], accepts: AgreementAccept[] = [{ kind: "ok" }]) {
  const get = vi.fn(async () => (gets.length > 1 ? gets.shift()! : gets[0]!));
  const accept = vi.fn(async () => (accepts.length > 1 ? accepts.shift()! : accepts[0]!));
  return { get, accept } satisfies AgreementClient;
}

/** A child that fetches HULC data on mount, through useHulcAccess like every flow. */
function DataChild({ load }: { load: () => Promise<unknown> }) {
  const { api } = useHulcAccess({ load }, () => ({ load }));
  const [done, setDone] = useState(false);
  useEffect(() => {
    void api.load().then(() => setDone(true));
  }, [api]);
  return <p data-testid="child">{done ? "loaded" : "loading"}</p>;
}

describe("agreement client", () => {
  it("the path is ONE constant built from the HULC base path", () => {
    expect(HULC_AGREEMENT_API).toBe(`${hulcApiBase("hulk")}/agreement`);
    expect(HULC_AGREEMENT_API).toBe("/api/departments/hulk/hulc/agreement");
  });

  it("the codes are the contract's own (no local copies)", () => {
    expect(HULC_ERROR_CODES).toContain("agreement_required");
    expect(HULC_ERROR_CODES).toContain("agreement_outdated");
    expect(HULC_CLIENT_CODES as readonly string[]).not.toContain("agreement_required");
    expect(HULC_CLIENT_CODES as readonly string[]).not.toContain("agreement_outdated");
  });

  it("GET reads HulcAgreementStatus {accepted, version, required}; anything malformed or failed is an error (no 404 fallback)", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(200, { accepted: false, version: KNOWN, required: true, error: "ignored" }))
      .mockResolvedValueOnce(json(404, { code: "not_found" }))
      .mockResolvedValueOnce(json(200, { accepted: false, version: KNOWN }))
      .mockResolvedValueOnce(json(200, { accepted: "yes", version: KNOWN, required: true }))
      .mockRejectedValueOnce(new TypeError("offline"));
    const client = createAgreementClient({ fetch });
    expect(await client.get()).toEqual({ kind: "ok", accepted: false, version: KNOWN, required: true });
    expect(await client.get()).toEqual({ kind: "error", code: "not_found" });
    expect(await client.get()).toEqual({ kind: "error", code: "server_error" });
    expect(await client.get()).toEqual({ kind: "error", code: "server_error" });
    expect(await client.get()).toEqual({ kind: "error", code: "network" });
    expect(fetch.mock.calls[0]![0]).toBe(HULC_AGREEMENT_API);
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "GET", credentials: "include", cache: "no-store" });
  });

  it("POST sends {version}; 201 is ok; 409 agreement_outdated is 'outdated'; server text is never kept", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(201, { accepted: true }))
      .mockResolvedValueOnce(json(409, { code: "agreement_outdated", error: "Some server sentence", version: "2027-draft-2" }))
      .mockResolvedValueOnce(json(500, { error: "db exploded" }));
    const client = createAgreementClient({ fetch });
    expect(await client.accept(KNOWN)).toEqual({ kind: "ok" });
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({ version: KNOWN });
    expect(await client.accept(KNOWN)).toEqual({ kind: "outdated" });
    const failed = await client.accept(KNOWN);
    expect(failed).toEqual({ kind: "error", code: "server_error" });
    expect(JSON.stringify(failed)).not.toContain("exploded");
  });

  it("wording is keyed by HULC_AGREEMENT_VERSION; an unknown version has none (never invented)", () => {
    expect(agreementWording(HULC_AGREEMENT_VERSION)).toBe(AGREEMENT_WORDING[HULC_AGREEMENT_VERSION]);
    expect(agreementWording("v1")).toBeNull();
    expect(agreementWording("v999")).toBeNull();
    expect(agreementWording("toString")).toBeNull();
    expect(agreementWording(null)).toBeNull();
  });

  it("withAgreementRequired calls back on 403 agreement_required only", async () => {
    const onRequired = vi.fn();
    const api = withAgreementRequired(
      {
        a: async () => ({ ok: false, code: "agreement_required", retryable: false, status: 403 }),
        b: async () => ({ ok: false, code: "forbidden", retryable: false, status: 403 }),
      },
      onRequired
    );
    await api.b();
    expect(onRequired).not.toHaveBeenCalled();
    await api.a();
    expect(onRequired).toHaveBeenCalledTimes(1);
  });
});

describe("AgreementGate", () => {
  it("accepted: the children render", async () => {
    const client = fakeClient([status(true)]);
    const host = render(
      <AgreementGate required client={client}>
        <p data-testid="child">hulc</p>
      </AgreementGate>
    );
    await settle();
    expect(host.querySelector('[data-testid="child"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="agreement"]')).toBeNull();
  });

  it("required false from the server (gate off for this caller): the children render even though not accepted", async () => {
    const client = fakeClient([status(false, KNOWN, false)]);
    const host = render(
      <AgreementGate required client={client}>
        <p data-testid="child">hulc</p>
      </AgreementGate>
    );
    await settle();
    expect(host.querySelector('[data-testid="child"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="agreement"]')).toBeNull();
  });

  it("while checking, nothing from HULC renders and no data fetch starts", async () => {
    let answer!: (s: AgreementStatus) => void;
    const client = { get: vi.fn(() => new Promise<AgreementStatus>((resolve) => (answer = resolve))), accept: vi.fn() };
    const load = vi.fn(async () => ({ ok: true, data: null }));
    const host = render(
      <AgreementGate required client={client}>
        <DataChild load={load} />
      </AgreementGate>
    );
    await settle();
    expect(host.querySelector('[data-testid="agreement-checking"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="child"]')).toBeNull();
    expect(load).not.toHaveBeenCalled();
    answer(status(true));
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("required and not accepted: the screen shows (PROVISIONAL wording, 44px button) and no children, no data", async () => {
    const client = fakeClient([status(false)]);
    const load = vi.fn(async () => ({ ok: true, data: null }));
    const host = render(
      <AgreementGate required client={client}>
        <DataChild load={load} />
      </AgreementGate>
    );
    await settle();
    const screen = host.querySelector('[data-testid="agreement"]')!;
    expect(screen).not.toBeNull();
    expect(screen.getAttribute("data-version")).toBe(HULC_AGREEMENT_VERSION);
    expect(screen.textContent).toContain(AGREEMENT_WORDING[KNOWN]!.title);
    for (const line of AGREEMENT_WORDING[KNOWN]!.lines) expect(screen.textContent).toContain(line);
    expect(screen.textContent).toContain(AGREEMENT.draftNote);
    const agree = screen.querySelector("button")!;
    expect(agree.textContent).toBe(AGREEMENT.agree);
    // The Hub's primary button: min-height 52px, so the target is 44px+.
    expect(agree.className).toContain("primary");
    expect(host.querySelector('[data-testid="child"]')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("I agree POSTs the version, then the children render", async () => {
    const client = fakeClient([status(false)]);
    const host = render(
      <AgreementGate required client={client}>
        <p data-testid="child">hulc</p>
      </AgreementGate>
    );
    await settle();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="agreement"] button')!.click());
    await settle();
    expect(client.accept).toHaveBeenCalledWith(KNOWN);
    expect(host.querySelector('[data-testid="child"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="agreement"]')).toBeNull();
  });

  it("a failed POST keeps the screen with our own sentence for the code", async () => {
    const client = fakeClient([status(false)], [{ kind: "error", code: "network" }]);
    const host = render(
      <AgreementGate required client={client}>
        <p data-testid="child">hulc</p>
      </AgreementGate>
    );
    await settle();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="agreement"] button')!.click());
    await settle();
    expect(host.querySelector('[data-testid="agreement"]')!.textContent).toContain(hulcErrorMessage("network"));
    expect(host.querySelector('[data-testid="child"]')).toBeNull();
  });

  it("409 agreement_outdated: GET again and show the NEW version's wording", async () => {
    const wording = AGREEMENT_WORDING as Record<string, (typeof AGREEMENT_WORDING)[string]>;
    wording["v-test-2"] = { status: "PLACEHOLDER", title: "Newer test wording", lines: ["A newer line."] };
    try {
      const client = fakeClient([status(false), status(false, "v-test-2")], [{ kind: "outdated" }, { kind: "ok" }]);
      const host = render(
        <AgreementGate required client={client}>
          <p data-testid="child">hulc</p>
        </AgreementGate>
      );
      await settle();
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="agreement"] button')!.click());
      await settle();
      expect(client.get).toHaveBeenCalledTimes(2);
      const screen = host.querySelector('[data-testid="agreement"]')!;
      expect(screen.getAttribute("data-version")).toBe("v-test-2");
      expect(screen.textContent).toContain("Newer test wording");
      expect(host.querySelector('[data-testid="child"]')).toBeNull();
      act(() => screen.querySelector("button")!.click());
      await settle();
      expect(client.accept).toHaveBeenLastCalledWith("v-test-2");
      expect(host.querySelector('[data-testid="child"]')).not.toBeNull();
    } finally {
      delete wording["v-test-2"];
    }
  });

  it("a GET failure: the children render, never blocked forever", async () => {
    for (const failed of [{ kind: "error", code: "network" }, { kind: "error", code: "server_error" }] as AgreementStatus[]) {
      const host = render(
        <AgreementGate required client={fakeClient([failed])}>
          <p data-testid="child">hulc</p>
        </AgreementGate>
      );
      await settle();
      expect(host.querySelector('[data-testid="child"]')).not.toBeNull();
    }
  });

  it("an unknown version shows the blocked 'ask your captain' state, no button, no invented text", async () => {
    const client = fakeClient([status(false, "v999")]);
    const host = render(
      <AgreementGate required client={client}>
        <p data-testid="child">hulc</p>
      </AgreementGate>
    );
    await settle();
    const blocked = host.querySelector('[data-testid="agreement-blocked"]')!;
    expect(blocked.textContent).toContain(AGREEMENT.unknownTitle);
    expect(blocked.textContent).toContain(AGREEMENT.unknownBody);
    expect(blocked.querySelector("button")).toBeNull();
    expect(host.querySelector('[data-testid="child"]')).toBeNull();
  });

  it("gate on by default: the GET always runs; the server's required=false (or accepted) opens it", async () => {
    for (const [hint, answer] of [
      [false, status(false, KNOWN, false)],
      [true, status(false, KNOWN, false)],
      [false, status(true, KNOWN, true)],
    ] as const) {
      const client = fakeClient([answer]);
      const host = render(
        <AgreementGate required={hint} client={client}>
          <p data-testid="child">hulc</p>
        </AgreementGate>
      );
      await settle();
      expect(client.get).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[data-testid="child"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="agreement"]')).toBeNull();
    }
  });

  it("the server's required && !accepted shows the screen even when the page's hint said not required", async () => {
    const client = fakeClient([status(false, HULC_AGREEMENT_VERSION, true), status(true, HULC_AGREEMENT_VERSION, true)]);
    const host = render(
      <AgreementGate required={false} client={client}>
        <p data-testid="child">hulc</p>
      </AgreementGate>
    );
    await settle();
    expect(host.querySelector('[data-testid="child"]')).toBeNull();
    const screen = host.querySelector('[data-testid="agreement"]');
    expect(screen?.getAttribute("data-version")).toBe("2026-12-draft-1");
  });

  it("403 agreement_required from a data call shows the agreement screen", async () => {
    for (const first of [status(true), status(false, KNOWN, false)]) {
      const client = fakeClient([first, status(false)]);
      const load = vi.fn(async () => ({ ok: false, code: "agreement_required", retryable: false, status: 403 }));
      const host = render(
        <AgreementGate required client={client}>
          <DataChild load={load} />
        </AgreementGate>
      );
      await settle();
      expect(load).toHaveBeenCalled();
      expect(host.querySelector('[data-testid="agreement"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="child"]')).toBeNull();
    }
  });

  it("403 agreement_required while the GET fails: the blocked state, not a loop", async () => {
    const client = fakeClient([{ kind: "error", code: "server_error" }]);
    const load = vi.fn(async () => ({ ok: false, code: "agreement_required", retryable: false, status: 403 }));
    const host = render(
      <AgreementGate required={false} client={client}>
        <DataChild load={load} />
      </AgreementGate>
    );
    await settle();
    expect(host.querySelector('[data-testid="agreement-blocked"]')).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
