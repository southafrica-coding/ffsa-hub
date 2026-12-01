/** @vitest-environment happy-dom */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ConnectSubmitError } from "./client";
import { ConnectForm } from "./connect-form";
import type { ConnectSubmitBody } from "./types";
import { cleanup, render, setValue, settle } from "../house-churches/test-render";

const css = readFileSync(path.join(process.cwd(), "src/components/missio/connect/connect.module.css"), "utf8");

function choose(form: HTMLFormElement, name: string, value: string) {
  const input = form.querySelector(`input[name=${name}][value="${value}"]`) as HTMLInputElement | null;
  if (!input) throw new Error(`missing ${name}=${value}`);
  input.click();
}

function select(form: HTMLFormElement, name: string, value: string) {
  setValue(form.querySelector(`select[name=${name}]`) as HTMLSelectElement, value);
}

/** Required fields except visit type, so a first Send can still stop on Choose one. */
async function fillRequired(form: HTMLFormElement, visit = true) {
  act(() => {
    setValue(form.querySelector("input[name=name]") as HTMLInputElement, "Lerato Mokoena");
    setValue(form.querySelector("input[name=phone]") as HTMLInputElement, "0825550142");
    setValue(form.querySelector("input[name=area]") as HTMLInputElement, "Grimbeek Park");
    choose(form, "wantsHouseChurch", "yes");
    choose(form, "knowsSomeone", "no");
    select(form, "ageRange", "25_34");
    select(form, "lifeStage", "university");
    select(form, "heardAbout", "friend_family");
    choose(form, "baptized", "yes");
    if (visit) choose(form, "visitType", "first_time");
  });
}

describe("connect card form", () => {
  const roots: Array<ReturnType<typeof render>["root"]> = [];
  const hosts: HTMLElement[] = [];

  afterEach(() => cleanup(roots, hosts));

  function mount(node: ReactNode) {
    const view = render(node);
    roots.push(view.root);
    hosts.push(view.host);
    return view.host;
  }

  it("hides the honeypot without display:none and always posts it as an empty string", async () => {
    const honeypot = css.match(/\.honeypot\s*\{[^}]+\}/)?.[0] ?? "";
    expect(honeypot).toMatch(/position:\s*absolute/);
    expect(honeypot).not.toMatch(/display:\s*none/);
    const page = readFileSync(path.join(process.cwd(), "src/app/connect/missio/page.tsx"), "utf8");
    expect(page).toContain("connectShareMetadata()");
    const { connectShareMetadata } = await import("@/lib/og/missio-share");
    expect(connectShareMetadata().robots).toEqual({ index: false, follow: false });

    const sent: { current: ConnectSubmitBody | null } = { current: null };
    const host = mount(
      <ConnectForm
        client={{
          submit: async (body) => {
            sent.current = body;
            return { ok: true };
          },
        }}
      />
    );
    const form = host.querySelector("form") as HTMLFormElement;
    const trap = form.querySelector("[data-testid=connect-honeypot]") as HTMLInputElement;
    expect(trap.getAttribute("name")).toBe("website");
    expect(trap.getAttribute("tabindex")).toBe("-1");
    expect(trap.getAttribute("autocomplete")).toBe("off");
    expect(trap.getAttribute("aria-hidden")).toBe("true");
    expect(form.querySelector("input[name=email]")).toBeTruthy();
    expect(form.textContent).toContain("So we can WhatsApp you.");
    expect(form.textContent).not.toContain("Nothing else.");
    expect(form.textContent).toContain("Which area do you live in?");
    expect(form.textContent).toContain("A bit about you");
    expect(form.textContent).toContain("Yes, please");
    setValue(trap, "https://spam.example");
    await fillRequired(form);
    expect(form.querySelector("[role=radiogroup] label")?.querySelector("input")).toBeTruthy();
    expect(form.textContent).toContain("Anything we can pray about?");
    await act(async () => {
      form.requestSubmit();
      await Promise.resolve();
    });
    await settle();
    expect(sent.current?.website).toBe("");
    expect(sent.current?.name).toBe("Lerato Mokoena");
    expect(sent.current?.area).toBe("Grimbeek Park");
    expect(sent.current?.wantsHouseChurch).toBe(true);
    expect(sent.current?.knowsSomeone).toBe(false);
    expect(sent.current?.knowsSomeoneNames).toBeNull();
    expect(sent.current?.ageRange).toBe("25_34");
    expect(sent.current?.lifeStage).toBe("university");
    expect(sent.current?.lifeStageOther).toBeNull();
    expect(sent.current?.heardAbout).toBe("friend_family");
    expect(sent.current?.heardAboutOther).toBeNull();
    expect(sent.current?.baptized).toBe(true);
    expect(sent.current?.baptismInterest).toBeNull();
    expect(sent.current?.wantsPrayer).toBe(false);
    const thanks = host.querySelector("[data-connect=thanks]") as HTMLElement;
    expect(thanks.textContent).toContain("Thank you.");
    expect(thanks.textContent).toContain("we’ll help you find a house church near you");
    expect(thanks.textContent).not.toContain("Lerato");
    expect(thanks.textContent).not.toContain("082");
  });

  it("shows client validation before it sends", async () => {
    let called = false;
    const host = mount(
      <ConnectForm
        client={{
          submit: async () => {
            called = true;
            return { ok: true };
          },
        }}
      />
    );
    const form = host.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.requestSubmit();
    });
    expect(called).toBe(false);
    expect(host.textContent).toContain("Enter your name.");
    expect(host.textContent).toContain("Enter a phone number.");
    expect(host.textContent).toContain("Enter the area you live in.");
    expect(form.querySelector("input[name=visitType]")).toBeTruthy();
    expect(host.textContent).not.toContain("Next");
    expect(host.querySelector("[data-testid=connect-banner]")?.textContent).toContain("to fix before sending");

    act(() => {
      setValue(form.querySelector("input[name=name]") as HTMLInputElement, "Naledi Mokoena");
      setValue(form.querySelector("input[name=phone]") as HTMLInputElement, "082 555 01");
    });
    await act(async () => {
      form.requestSubmit();
    });
    expect(host.textContent).toContain("That’s 8 digits. A South African cellphone number has 10.");
  });

  it("shows field errors from a 400 and friendly copy for 429 and 500", async () => {
    const cases: Array<{ error: ConnectSubmitError; text: string; hidden: string }> = [
      {
        error: new ConnectSubmitError(400, "invalid_input", null, { phone: "Use a mobile number." }),
        text: "Use a mobile number.",
        hidden: "RAW SERVER TEXT",
      },
      {
        error: new ConnectSubmitError(429, "rate_limited", 30, {}),
        text: "Please wait 30 seconds, then try again.",
        hidden: "RAW SERVER TEXT",
      },
      {
        error: new ConnectSubmitError(500, "server_error", null, {}),
        text: "That didn’t go through. Please try again.",
        hidden: "database exploded",
      },
    ];

    for (const item of cases) {
      const host = mount(
        <ConnectForm
          client={{
            submit: async () => {
              throw item.error;
            },
          }}
        />
      );
      const form = host.querySelector("form") as HTMLFormElement;
      await fillRequired(form);
      await act(async () => {
        form.requestSubmit();
        await Promise.resolve();
      });
      await settle();
      expect(host.textContent).toContain(item.text);
      expect(host.textContent).not.toContain(item.hidden);
      expect(host.querySelector("button[type=submit]")?.hasAttribute("disabled")).toBe(false);
      act(() => {
        roots.pop()?.unmount();
        hosts.pop()?.remove();
      });
    }
  });

  it("shows the consent line and STOP line above Send", async () => {
    const host = mount(<ConnectForm client={{ submit: async () => ({ ok: true }) }} />);
    const consent = host.querySelector("[data-testid=connect-consent]");
    expect(consent?.textContent).toContain("to help you join a house church if you asked");
    expect(consent?.textContent).toContain("you can ask us to remove them anytime");
    expect(consent?.querySelector("a")?.getAttribute("href")).toBe("/legal/consent");
    expect(host.textContent).toContain("You can reply STOP at any time if you don’t want WhatsApp messages from Missio.");
  });

  it("shows and clears dependent fields when the parent answer changes, and sends null", async () => {
    const sent: { current: ConnectSubmitBody | null } = { current: null };
    const host = mount(
      <ConnectForm
        client={{
          submit: async (body) => {
            sent.current = body;
            return { ok: true };
          },
        }}
      />
    );
    const form = host.querySelector("form") as HTMLFormElement;
    await fillRequired(form);

    act(() => {
      choose(form, "knowsSomeone", "yes");
      select(form, "lifeStage", "other");
      select(form, "heardAbout", "other");
      choose(form, "baptized", "no");
    });
    expect(form.querySelector("input[name=knowsSomeoneNames]")).toBeTruthy();
    expect(form.querySelector("input[name=lifeStageOther]")).toBeTruthy();
    expect(form.querySelector("input[name=heardAboutOther]")).toBeTruthy();
    expect(form.querySelector("input[name=baptismInterest]")).toBeTruthy();

    act(() => {
      setValue(form.querySelector("input[name=knowsSomeoneNames]") as HTMLInputElement, "Thabo, North house");
      setValue(form.querySelector("input[name=lifeStageOther]") as HTMLInputElement, "Gap year");
      setValue(form.querySelector("input[name=heardAboutOther]") as HTMLInputElement, "A poster");
      choose(form, "baptismInterest", "maybe");
    });

    act(() => {
      choose(form, "knowsSomeone", "no");
      select(form, "lifeStage", "working");
      select(form, "heardAbout", "social");
      choose(form, "baptized", "yes");
    });
    expect(form.querySelector("input[name=knowsSomeoneNames]")).toBeNull();
    expect(form.querySelector("input[name=lifeStageOther]")).toBeNull();
    expect(form.querySelector("input[name=heardAboutOther]")).toBeNull();
    expect(form.querySelector("input[name=baptismInterest]")).toBeNull();

    await act(async () => {
      form.requestSubmit();
      await Promise.resolve();
    });
    await settle();
    expect(sent.current?.knowsSomeone).toBe(false);
    expect(sent.current?.knowsSomeoneNames).toBeNull();
    expect(sent.current?.lifeStage).toBe("working");
    expect(sent.current?.lifeStageOther).toBeNull();
    expect(sent.current?.heardAbout).toBe("social");
    expect(sent.current?.heardAboutOther).toBeNull();
    expect(sent.current?.baptized).toBe(true);
    expect(sent.current?.baptismInterest).toBeNull();
  });

  it("clears the optional know-anyone answer and the names with the Clear control", async () => {
    const sent: { current: ConnectSubmitBody | null } = { current: null };
    const host = mount(
      <ConnectForm
        client={{
          submit: async (body) => {
            sent.current = body;
            return { ok: true };
          },
        }}
      />
    );
    const form = host.querySelector("form") as HTMLFormElement;
    await fillRequired(form);

    act(() => {
      choose(form, "knowsSomeone", "yes");
    });
    act(() => {
      setValue(form.querySelector("input[name=knowsSomeoneNames]") as HTMLInputElement, "Thabo, North house");
    });
    expect(form.querySelector("input[name=knowsSomeoneNames]")).toBeTruthy();
    const clear = form.querySelector("[data-testid=connect-knows-clear]") as HTMLButtonElement;
    expect(clear).toBeTruthy();
    expect(clear.textContent).toBe("Clear");

    act(() => {
      clear.click();
    });
    expect(form.querySelector("input[name=knowsSomeoneNames]")).toBeNull();
    expect((form.querySelector('input[name=knowsSomeone][value="yes"]') as HTMLInputElement).checked).toBe(false);
    expect((form.querySelector('input[name=knowsSomeone][value="no"]') as HTMLInputElement).checked).toBe(false);
    expect(form.querySelector("[data-testid=connect-knows-clear]")).toBeNull();

    await act(async () => {
      form.requestSubmit();
      await Promise.resolve();
    });
    await settle();
    expect(sent.current?.knowsSomeone).toBeNull();
    expect(sent.current?.knowsSomeoneNames).toBeNull();
  });

  it("clears the know-anyone answer when the selected choice is tapped again", async () => {
    const sent: { current: ConnectSubmitBody | null } = { current: null };
    const host = mount(
      <ConnectForm
        client={{
          submit: async (body) => {
            sent.current = body;
            return { ok: true };
          },
        }}
      />
    );
    const form = host.querySelector("form") as HTMLFormElement;
    await fillRequired(form);

    act(() => {
      choose(form, "knowsSomeone", "yes");
    });
    act(() => {
      setValue(form.querySelector("input[name=knowsSomeoneNames]") as HTMLInputElement, "Thabo, North house");
    });
    act(() => {
      choose(form, "knowsSomeone", "yes");
    });
    expect(form.querySelector("input[name=knowsSomeoneNames]")).toBeNull();
    expect((form.querySelector('input[name=knowsSomeone][value="yes"]') as HTMLInputElement).checked).toBe(false);
    expect(form.querySelector("[data-testid=connect-knows-clear]")).toBeNull();

    await act(async () => {
      form.requestSubmit();
      await Promise.resolve();
    });
    await settle();
    expect(sent.current?.knowsSomeone).toBeNull();
    expect(sent.current?.knowsSomeoneNames).toBeNull();
  });
});
