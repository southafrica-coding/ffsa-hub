/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryOutboxStore, createOutbox, type Outbox, type SendResult } from "./outbox";
import { useOutboxCount } from "./use-outbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NIGHT = "11111111-1111-4111-8111-111111111111";

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
});

function Probe({ outbox }: { outbox: Outbox }) {
  const { pending, online } = useOutboxCount(outbox);
  return (
    <p>
      {pending}|{online ? "online" : "offline"}
    </p>
  );
}

async function settle() {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("useOutboxCount", () => {
  it("shows the waiting count and flushes when the browser comes back online", async () => {
    let reply: SendResult = { ok: false, code: "offline", retryable: true };
    let sends = 0;
    const outbox = createOutbox({
      store: createMemoryOutboxStore(),
      ownerUserId: "user-1",
      send: async () => {
        sends++;
        return reply;
      },
    });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "healed", 1);

    const mount = document.createElement("div");
    document.body.appendChild(mount);
    root = createRoot(mount);
    act(() => root!.render(<Probe outbox={outbox} />));
    await settle();
    // The mount flush failed (offline), so both are still waiting.
    expect(mount.textContent).toBe("2|online");
    expect(sends).toBe(1);

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(mount.textContent).toBe("2|offline");

    reply = { ok: true };
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    expect(mount.textContent).toBe("0|online");
    expect(sends).toBe(3);
  });

  it("stops listening after unmount", async () => {
    let sends = 0;
    const outbox = createOutbox({
      store: createMemoryOutboxStore(),
      ownerUserId: "user-1",
      send: async () => {
        sends++;
        return { ok: false, code: "network", retryable: true };
      },
    });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    root = createRoot(mount);
    act(() => root!.render(<Probe outbox={outbox} />));
    await settle();
    act(() => root!.unmount());
    root = null;
    const before = sends;
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(sends).toBe(before);
  });
});
