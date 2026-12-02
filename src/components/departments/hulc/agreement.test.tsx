/** @vitest-environment happy-dom */
import { act, useEffect, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hulcApiBase } from "@/lib/hulc/contract";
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
import { hulcErrorMessage } from "./errors";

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

const KNOWN = Object.keys(AGREEMENT_WORDING)[0]!;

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

  it("GET reads {accepted, version}; 404 is 'unavailable'; anything malformed is an error", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(200, { accepted: false, version: "v1", error: "ignored" }))
      .mockResolvedValueOnce(json(404, { code: "not_found" }))
      .mockResolvedValueOnce(json(200, { accepted: "yes" }))
      .mockRejectedValueOnce(new TypeError("offline"));
    const client = createAgreementClient({ fetch });
    expect(await client.get()).toEqual({ kind: "ok", accepted: false, version: "v1" });
    expect(await client.get()).toEqual({ kind: "unavailable" });
    expect(await client.get()).toEqual({ kind: "error", code: "server_error" });
    expect(await client.get()).toEqual({ kind: "error", code: "network" });
    expect(fetch.mock.calls[0]![0]).toBe(HULC_AGREEMENT_API);
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "GET", credentials: "include", cache: "no-store" });
  });

  it("POST sends {version}; 201 is ok; 409 agreement_outdated is 'outdated'; server text is never kept", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(201, { accepted: true }))
      .mockResolvedValueOnce(json(409, { code: "agreement_outdated", error: "Some server sentence" }))
      .mockResolvedValueOnce(json(500, { error: "db exploded" }));
    const client = createAgreementClient({ fetch });
    expect(await client.accept("v1")).toEqual({ kind: "ok" });
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({ version: "v1" });
    expect(await client.accept("v1")).toEqual({ kind: "outdated" });
    const failed = await client.accept("v1");
    expect(failed).toEqual({ kind: "error", code: "server_error" });
    expect(JSON.stringify(failed)).not.toContain("exploded");
  });

  it("wording is looked up by version; an unknown version has none (never invented)", () => {
    expect(agreementWording(KNOWN)).toBe(AGREEMENT_WORDING[KNOWN]);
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
    const client = fakeClient([{ kind: "ok", accepted: true, version: KNOWN }]);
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
    let answer!: (status: AgreementStatus) => void;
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
    answer({ kind: "ok", accepted: true, version: KNOWN });
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("not accepted: the screen shows (PROVISIONAL wording, 44px button) and no children, no data", async () => {
    const client = fakeClient([{ kind: "ok", accepted: false, version: KNOWN }]);
    const load = vi.fn(async () => ({ ok: true, data: null }));
    const host = render(
      <AgreementGate required client={client}>
        <DataChild load={load} />
      </AgreementGate>
    );
    await settle();
    const screen = host.querySelector('[data-testid="agreement"]')!;
    expect(screen).not.toBeNull();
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
    const client = fakeClient([{ kind: "ok", accepted: false, version: KNOWN }]);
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
    const client = fakeClient([{ kind: "ok", accepted: false, version: KNOWN }], [{ kind: "error", code: "network" }]);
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
      const client = fakeClient(
        [
          { kind: "ok", accepted: false, version: KNOWN },
          { kind: "ok", accepted: false, version: "v-test-2" },
        ],
        [{ kind: "outdated" }, { kind: "ok" }]
      );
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

  it("GET 404 (route not there yet) or a network error: the children render, never blocked forever", async () => {
    for (const status of [{ kind: "unavailable" }, { kind: "error", code: "network" }] as AgreementStatus[]) {
      const host = render(
        <AgreementGate required client={fakeClient([status])}>
          <p data-testid="child">hulc</p>
        </AgreementGate>
      );
      await settle();
      expect(host.querySelector('[data-testid="child"]'), status.kind).not.toBeNull();
    }
  });

  it("an unknown version shows the blocked 'ask your captain' state, no button, no invented text", async () => {
    const client = fakeClient([{ kind: "ok", accepted: false, version: "v999" }]);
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

  it("not required: no GET, the children render straight away", async () => {
    const client = fakeClient([{ kind: "ok", accepted: false, version: KNOWN }]);
    const host = render(
      <AgreementGate required={false} client={client}>
        <p data-testid="child">hulc</p>
      </AgreementGate>
    );
    await settle();
    expect(client.get).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="child"]')).not.toBeNull();
  });

  it("403 agreement_required from a data call (even after a 404 GET) shows the agreement screen", async () => {
    for (const first of [{ kind: "unavailable" }, { kind: "ok", accepted: true, version: KNOWN }] as AgreementStatus[]) {
      const client = fakeClient([first, { kind: "ok", accepted: false, version: KNOWN }]);
      const load = vi.fn(async () => ({ ok: false, code: "agreement_required", retryable: false, status: 403 }));
      const host = render(
        <AgreementGate required client={client}>
          <DataChild load={load} />
        </AgreementGate>
      );
      await settle();
      expect(load).toHaveBeenCalled();
      expect(host.querySelector('[data-testid="agreement"]'), first.kind).not.toBeNull();
      expect(host.querySelector('[data-testid="child"]')).toBeNull();
    }
  });

  it("403 agreement_required with no agreement route at all: the blocked state, not a loop", async () => {
    const client = fakeClient([{ kind: "unavailable" }]);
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
