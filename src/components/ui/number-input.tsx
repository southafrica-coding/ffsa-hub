"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";

/**
 * Hide the native up/down arrows on a type=number field (Carienke VN3).
 * WebKit uses the pseudo-elements; Firefox uses appearance: textfield.
 */
export const NUMBER_INPUT_SPINNER_CLASS =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

/**
 * Amount and rate field used on Outreach finance forms.
 *
 * Same as `Input type="number"` for typing, decimals, min/max/step and
 * the mobile decimal keyboard (`inputMode="decimal"`), but without the
 * spinner arrows. A wheel or trackpad over a focused field is cancelled
 * with a native non-passive listener so the number cannot change, then
 * the field blurs so later scrolls move the page.
 *
 * React's onWheel is passive, so preventDefault there is a no-op.
 */
export const NumberInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, onWheel, inputMode = "decimal", type = "number", ...props }, ref) => {
  const innerRef = React.useRef<HTMLInputElement | null>(null);
  const onWheelRef = React.useRef(onWheel);
  onWheelRef.current = onWheel;

  const setRefs = React.useCallback(
    (el: HTMLInputElement | null) => {
      innerRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref]
  );

  React.useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (document.activeElement === el) {
        e.preventDefault();
        el.blur();
      }
      onWheelRef.current?.(e as unknown as React.WheelEvent<HTMLInputElement>);
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  return (
    <Input
      {...props}
      ref={setRefs}
      type={type}
      inputMode={inputMode}
      className={cn(NUMBER_INPUT_SPINNER_CLASS, className)}
    />
  );
});
NumberInput.displayName = "NumberInput";
