/** @vitest-environment happy-dom */
import { createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { NUMBER_INPUT_SPINNER_CLASS, NumberInput } from "./number-input";

function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return { host, root };
}

const roots: Root[] = [];
const hosts: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  for (const host of hosts.splice(0)) host.remove();
});

function mount(node: ReactNode) {
  const view = render(node);
  roots.push(view.root);
  hosts.push(view.host);
  return view.host;
}

function TypedNumberInput({ initial = "729.19" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return createElement(NumberInput, {
    value,
    "aria-label": "Rand charged",
    onChange: (e) => setValue(e.target.value),
  });
}

describe("NumberInput (outreach amount and rate fields)", () => {
  it("keeps type=number and the mobile decimal keyboard, and hides spinner arrows", () => {
    const host = mount(createElement(NumberInput, { value: "570", onChange: () => {} }));
    const input = host.querySelector("input") as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.type).toBe("number");
    expect(input.inputMode).toBe("decimal");
    expect(input.className).toContain(NUMBER_INPUT_SPINNER_CLASS.split(" ")[0]);
    expect(NUMBER_INPUT_SPINNER_CLASS).toContain("[appearance:textfield]");
    expect(NUMBER_INPUT_SPINNER_CLASS).toContain("::-webkit-inner-spin-button");
    expect(NUMBER_INPUT_SPINNER_CLASS).toContain("appearance-none");
  });

  it("cancels a wheel on a focused field (native non-passive listener) and blurs so the value cannot change", () => {
    const host = mount(createElement(TypedNumberInput));
    const input = host.querySelector("input") as HTMLInputElement;
    act(() => input.focus());
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("729.19");
    let ev!: WheelEvent;
    act(() => {
      ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
      input.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(input);
    expect(input.value).toBe("729.19");
  });

  it("does not preventDefault on a wheel when the field is not focused", () => {
    const host = mount(createElement(TypedNumberInput));
    const input = host.querySelector("input") as HTMLInputElement;
    expect(document.activeElement).not.toBe(input);
    let ev!: WheelEvent;
    act(() => {
      ev = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
      input.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(false);
    expect(input.value).toBe("729.19");
  });

  it("still lets the person type a decimal", () => {
    const host = mount(createElement(TypedNumberInput, { initial: "" }));
    const input = host.querySelector("input") as HTMLInputElement;
    act(() => {
      input.focus();
      const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      proto?.call(input, "1300.50");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(input.value).toBe("1300.50");
  });
});
