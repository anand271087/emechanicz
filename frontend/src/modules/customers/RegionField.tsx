import { useState } from "react";
import { Field, Input, Select } from "../../components/ui";
import { INDIAN_STATES, OUTSIDE_INDIA, UNION_TERRITORIES } from "../../lib/states";

const inIndia = (v: string) => (INDIAN_STATES as readonly string[]).includes(v) || (UNION_TERRITORIES as readonly string[]).includes(v);

/** Region: an Indian state / union territory, or "Outside India" with the country typed beside it. */
export default function RegionField({ value, onChange, label = "Region" }:
  { value: string; onChange: (v: string) => void; label?: string }) {
  // Remembered while the country box is still empty; otherwise follows the value.
  const [abroadPicked, setAbroadPicked] = useState(false);
  const abroad = abroadPicked || (!!value && !inIndia(value));
  const country = abroad && value !== OUTSIDE_INDIA ? value : "";
  return (
    <div className={`grid gap-2.5 ${abroad ? "sm:grid-cols-2" : ""}`}>
      <Field label={label}>{(id) => (
        <Select id={id} value={abroad ? OUTSIDE_INDIA : value} onChange={(e) => {
          const v = e.target.value;
          setAbroadPicked(v === OUTSIDE_INDIA);
          onChange(v === OUTSIDE_INDIA ? "" : v);
        }}>
          <option value="">Pick the state…</option>
          <optgroup label="States">{INDIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}</optgroup>
          <optgroup label="Union territories">{UNION_TERRITORIES.map((s) => <option key={s} value={s}>{s}</option>)}</optgroup>
          <option value={OUTSIDE_INDIA}>{OUTSIDE_INDIA}</option>
        </Select>
      )}</Field>
      {abroad && (
        <Field label="Country / region">{(id) => (
          <Input id={id} value={country} maxLength={60} placeholder="e.g. Germany" onChange={(e) => onChange(e.target.value)} />
        )}</Field>
      )}
    </div>
  );
}
