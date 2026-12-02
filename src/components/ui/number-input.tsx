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
 * spinner arrows, and a wheel or trackpad over a focused field blurs it
 * so the page scrolls instead of changing the number.
 */
export const NumberInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, onWheel, inputMode = "decimal", type = "number", ...props }, ref) => {
  return (
    <Input
      {...props}
      ref={ref}
      type={type}
      inputMode={inputMode}
      onWheel={(e) => {
        e.preventDefault();
        e.currentTarget.blur();
        onWheel?.(e);
      }}
      className={cn(NUMBER_INPUT_SPINNER_CLASS, className)}
    />
  );
});
NumberInput.displayName = "NumberInput";
