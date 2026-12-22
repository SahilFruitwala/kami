import { Input } from "@/components/ui/input.tsx";
import type { PlaceResult } from "@/lib/api/types";
import type { PlaceTab } from "@/lib/shelves.ts";

export type PlaceFieldValues = {
  address: string;
  cuisine: string;
  price: string;
  rating: string;
};

const LABEL = "font-sans text-xs font-semibold text-ink";

/** Address, plus cuisine, price and rating for restaurants. Shared by add and edit. */
export function PlaceFields({
  tab,
  idPrefix,
  values,
  onChange,
}: {
  tab: PlaceTab;
  idPrefix: string;
  values: Partial<PlaceFieldValues>;
  onChange: (field: keyof PlaceFieldValues, value: string) => void;
}) {
  const field = (name: keyof PlaceFieldValues) => ({
    id: `${idPrefix}-${name}`,
    value: values[name] ?? "",
    onChange: (e: { target: { value: string } }) => onChange(name, e.target.value),
    autoComplete: "off",
  });
  return (
    <>
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-address`} className={LABEL}>
          Address (optional)
        </label>
        <Input {...field("address")} maxLength={500} placeholder="Street, city" />
      </div>
      {tab === "restaurant" ? (
        <>
          <div className="space-y-1.5">
            <label htmlFor={`${idPrefix}-cuisine`} className={LABEL}>
              Cuisine (optional)
            </label>
            <Input {...field("cuisine")} maxLength={100} placeholder="Ramen, tapas…" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor={`${idPrefix}-price`} className={LABEL}>
                Price (optional)
              </label>
              <Input {...field("price")} maxLength={60} placeholder="$$" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${idPrefix}-rating`} className={LABEL}>
                Rating out of 5
              </label>
              <Input
                {...field("rating")}
                type="number"
                inputMode="decimal"
                min={0}
                max={5}
                step="any"
                className="tabular-nums"
              />
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}

/**
 * The credit Google requires wherever its place data is shown without a map:
 * this exact text, untranslated, on one line, at 12px or more, in black or white.
 * https://developers.google.com/maps/documentation/places/web-service/policies
 */
export function GoogleMapsCredit({
  attributions = [],
}: {
  attributions?: PlaceResult["attributions"];
}) {
  return (
    <p className="font-sans text-xs text-ink-muted">
      <span
        translate="no"
        className="whitespace-nowrap text-[#1F1F1F] dark:text-white"
        style={{ fontFamily: "Roboto, Arial, sans-serif" }}
      >
        Google Maps
      </span>
      {attributions.map((a) => (
        <span key={a.provider}>
          {", "}
          {a.uri ? (
            <a href={a.uri} target="_blank" rel="noreferrer" className="underline">
              {a.provider}
            </a>
          ) : (
            a.provider
          )}
        </span>
      ))}
    </p>
  );
}
