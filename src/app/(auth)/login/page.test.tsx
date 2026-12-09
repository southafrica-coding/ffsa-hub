/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const db = vi.hoisted(() => ({
  userRoles: [] as string[],
  missio: [] as string[] as string[] | "error",
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/image", () => ({ default: (props: { alt: string }) => <span>{props.alt}</span> }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: async () => ({ error: null }),
      getUser: async () => ({ data: { user: { id: "user-1" } } }),
      signOut: async () => ({}),
    },
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: (column: string) => {
          if (table === "user_roles") {
            return Promise.resolve({ data: db.userRoles.map((name) => ({ roles: { name } })), error: null });
          }
          if (column === "organisations.slug") {
            if (db.missio === "error") return Promise.resolve({ data: null, error: { message: "boom" } });
            return Promise.resolve({ data: db.missio.map((role) => ({ role })), error: null });
          }
          return query;
        },
      };
      return query;
    },
  }),
}));

import LoginPage from "./page";

const roots: Root[] = [];

afterEach(() => {
  while (roots.length) act(() => roots.pop()?.unmount());
  document.body.innerHTML = "";
  router.push.mockReset();
  router.refresh.mockReset();
  window.history.replaceState({}, "", "/");
});

async function signIn(): Promise<string | undefined> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<LoginPage />));
  const form = host.querySelector("form") as HTMLFormElement;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  return router.push.mock.calls[0]?.[0];
}

describe("login destination", () => {
  it("sends FFSA staff to the dashboard, even with Missio roles", async () => {
    db.userRoles = ["staff"];
    db.missio = ["pastor"];
    expect(await signIn()).toBe("/dashboard");
  });

  it("sends a Missio pastor who isn't FFSA staff to Missio", async () => {
    db.userRoles = ["self_service"];
    db.missio = ["pastor"];
    expect(await signIn()).toBe("/missio");
  });

  it("sends a Sundays-only team leader to Missio", async () => {
    db.userRoles = [];
    db.missio = ["team_leader"];
    expect(await signIn()).toBe("/missio");
  });

  it("sends everyone else to their profile", async () => {
    db.userRoles = ["self_service"];
    db.missio = [];
    expect(await signIn()).toBe("/profile");
  });

  it("falls back to the old answer when the Missio read fails", async () => {
    db.userRoles = ["self_service"];
    db.missio = "error";
    expect(await signIn()).toBe("/profile");
    router.push.mockReset();
    db.userRoles = ["admin"];
    expect(await signIn()).toBe("/dashboard");
  });
});

describe("login destination with a remembered redirect", () => {
  const at = (search: string) => window.history.replaceState({}, "", `/login${search}`);
  const enc = encodeURIComponent;

  it("goes back to the page the person came from, query included", async () => {
    db.userRoles = ["self_service"];
    db.missio = ["pastor"];
    at(`?redirect=${enc("/missio/sundays/volunteers?tab=feedback")}`);
    expect(await signIn()).toBe("/missio/sundays/volunteers?tab=feedback");
  });

  it("keeps a multi-param, encoded query as it was", async () => {
    db.userRoles = ["staff"];
    at(`?redirect=${enc("/finance/reports?a=1&q=hello%20world&b=x%26y")}`);
    expect(await signIn()).toBe("/finance/reports?a=1&q=hello%20world&b=x%26y");
  });

  it.each(["//evil.com", "/\\evil.com", "https://evil.com", "%2F%2Fevil.com", "javascript:alert(1)", "/%2F%2Fevil.com", "/login?redirect=/x"])(
    "ignores %j and lands where the role rule says (Missio first for a pastor)",
    async (value) => {
      db.userRoles = ["self_service"];
      db.missio = ["pastor"];
      at(`?redirect=${enc(value)}`);
      expect(await signIn()).toBe("/missio");
    },
  );

  it("an already-encoded payload in the raw query string is also refused", async () => {
    db.userRoles = ["self_service"];
    db.missio = ["pastor"];
    at("?redirect=%252F%252Fevil.com");
    expect(await signIn()).toBe("/missio");
  });

  it("no redirect at all is the #821 behaviour: a non-staff pastor lands in /missio", async () => {
    db.userRoles = ["self_service"];
    db.missio = ["pastor"];
    at("");
    expect(await signIn()).toBe("/missio");
  });
});
