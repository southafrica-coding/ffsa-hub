"use client";

// Checkout: how the order reaches the buyer. Collect at the base is free;
// shipping is a flat fee for South Africa and asks for an address and a phone.
// Presentational: the form owns the state and the submit.

import { cn } from "@/lib/utils/cn";
import {
  SA_PROVINCES,
  formatShippingFee,
  type FulfilmentChoice,
  type ShippingAddressDraft,
  type ShippingErrors,
  type ShippingFieldKey,
} from "@/lib/store/shipping-client";
import { inputClass } from "../_components/ui";

/** The id the form focuses when a field has an error. */
export const shipFieldId = (k: ShippingFieldKey | "line2") => `ship-${k}`;

function ShipField({
  name,
  label,
  error,
  hint,
  required,
  children,
}: {
  name: ShippingFieldKey | "line2";
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  const id = shipFieldId(name);
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mono-label mb-1.5 block">
        {label}
        {!required && <span className="ml-1 normal-case tracking-normal text-[color:var(--text-tertiary)]">(optional)</span>}
      </label>
      {children}
      {hint && !error && <p className="mt-1.5 text-[12px] text-[color:var(--text-tertiary)]">{hint}</p>}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function ChoiceCard({
  value,
  checked,
  onSelect,
  title,
  price,
  hint,
}: {
  value: FulfilmentChoice;
  checked: boolean;
  onSelect: () => void;
  title: string;
  price: string;
  hint: string;
}) {
  return (
    <label className="relative block cursor-pointer">
      <input type="radio" name="fulfilment" value={value} checked={checked} onChange={onSelect} className="peer sr-only" />
      <span
        className={cn(
          "flex min-h-16 items-start gap-3 border px-4 py-3 transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink",
          checked ? "border-ink bg-bone" : "border-rule-strong hover:border-ink"
        )}
      >
        <span aria-hidden="true" className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center border border-ink bg-white">
          {checked && <span className="h-2.5 w-2.5 bg-ink" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="font-mono text-[11px] font-bold uppercase tracking-[0.14em]">{title}</span>
            <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums">{price}</span>
          </span>
          <span className="mt-1 block font-sans text-[13px] normal-case tracking-normal text-[color:var(--text-secondary)]">{hint}</span>
        </span>
      </span>
    </label>
  );
}

export function DeliverySection({
  feeCents,
  choice,
  onChoice,
  address,
  onAddress,
  phone,
  onPhone,
  errors,
}: {
  feeCents: number;
  choice: FulfilmentChoice;
  onChoice: (c: FulfilmentChoice) => void;
  address: ShippingAddressDraft;
  onAddress: (patch: Partial<ShippingAddressDraft>, field?: ShippingFieldKey) => void;
  phone: string;
  onPhone: (v: string) => void;
  errors: ShippingErrors;
}) {
  const ship = choice === "ship";
  const props = (k: ShippingFieldKey | "line2") => {
    const err = k === "line2" ? undefined : errors[k];
    return {
      id: shipFieldId(k),
      "aria-invalid": err ? true : undefined,
      "aria-describedby": err ? `${shipFieldId(k)}-error` : undefined,
    };
  };

  return (
    <section>
      <div className="section-bar">
        <span className="section-bar-title">Delivery</span>
        <span className="section-bar-meta">{ship ? formatShippingFee(feeCents).toUpperCase() : "FREE"}</span>
      </div>
      <div className="space-y-4 border-x border-b border-rule p-4">
        <fieldset className="min-w-0">
          <legend className="sr-only">How would you like to get your order?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <ChoiceCard
              value="pickup"
              checked={!ship}
              onSelect={() => onChoice("pickup")}
              title="Collect at base"
              price="Free"
              hint="Collect from reception in Potchefstroom. We'll email you when it's ready."
            />
            <ChoiceCard
              value="ship"
              checked={ship}
              onSelect={() => onChoice("ship")}
              title="Ship in South Africa"
              price={formatShippingFee(feeCents)}
              hint="One flat fee per order, anywhere in South Africa."
            />
          </div>
        </fieldset>

        {ship && (
          <div className="grid gap-4 border-l-[3px] border-yellow pl-3 sm:grid-cols-2" data-testid="shipping-fields">
            <p className="text-[13px] text-[color:var(--text-secondary)] sm:col-span-2">Where should we send it? South Africa only.</p>
            <div className="sm:col-span-2">
              <ShipField name="line1" label="Street address" required error={errors.line1}>
                <input {...props("line1")} aria-required="true" autoComplete="address-line1" value={address.line1} maxLength={120} onChange={(e) => onAddress({ line1: e.target.value }, "line1")} className={inputClass} />
              </ShipField>
            </div>
            <div className="sm:col-span-2">
              <ShipField name="line2" label="Apartment, complex or suburb">
                <input {...props("line2")} autoComplete="address-line2" value={address.line2} maxLength={120} onChange={(e) => onAddress({ line2: e.target.value })} className={inputClass} />
              </ShipField>
            </div>
            <ShipField name="city" label="Town or city" required error={errors.city}>
              <input {...props("city")} aria-required="true" autoComplete="address-level2" value={address.city} maxLength={80} onChange={(e) => onAddress({ city: e.target.value }, "city")} className={inputClass} />
            </ShipField>
            <ShipField name="province" label="Province" required error={errors.province}>
              <select {...props("province")} aria-required="true" autoComplete="address-level1" value={address.province} onChange={(e) => onAddress({ province: e.target.value as ShippingAddressDraft["province"] }, "province")} className={inputClass}>
                <option value="">Choose a province</option>
                {SA_PROVINCES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </ShipField>
            <ShipField name="postal_code" label="Postal code" required error={errors.postal_code}>
              <input {...props("postal_code")} aria-required="true" autoComplete="postal-code" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={address.postal_code} onChange={(e) => onAddress({ postal_code: e.target.value.replace(/\D/g, "") }, "postal_code")} className={inputClass} />
            </ShipField>
            <ShipField name="phone" label="Phone" required error={errors.phone} hint="The courier calls this if they can't find you.">
              <input {...props("phone")} aria-required="true" type="tel" inputMode="tel" autoComplete="tel" value={phone} maxLength={30} onChange={(e) => onPhone(e.target.value)} className={inputClass} />
            </ShipField>
          </div>
        )}
      </div>
    </section>
  );
}
