import { Button, Textarea } from "../../components/ui";

interface Props {
  items: string[];
  onChange: (items: string[]) => void;
  /** Singular noun for labels and the add button, e.g. "term", "deliverable". */
  noun: string;
  /** Marker shown before each item, e.g. "1", "•", "a". */
  marker: (index: number) => string;
  hint?: string;
  extraAction?: React.ReactNode;
  /** Number used in the first item's label, so two lists on one page never share labels. */
  labelStart?: number;
}

export default function ListEditor({ items, onChange, noun, marker, hint, extraAction, labelStart = 1 }: Props) {
  const set = (i: number, v: string) => onChange(items.map((t, j) => (j === i ? v : t)));
  const Noun = noun[0].toUpperCase() + noun.slice(1);
  return (
    <div className="space-y-2">
      {hint && <p className="text-sm text-muted">{hint}</p>}
      <ol className="space-y-2">
        {items.map((t, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="w-7 shrink-0 pt-2 text-right font-semibold text-navy">{marker(i)}</span>
            <Textarea aria-label={`${Noun} ${labelStart + i}`} rows={1} value={t} onChange={(e) => set(i, e.target.value)}
              className="field-sizing-content min-h-10 flex-1 resize-none" />
            <button type="button" aria-label={`Remove ${noun} ${labelStart + i}`} title={`Remove ${noun}`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              className="grid size-10 shrink-0 place-items-center rounded-md border border-line text-danger hover:bg-danger-soft">
              ✕
            </button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => onChange([...items, ""])}>Add {noun}</Button>
        {extraAction}
      </div>
    </div>
  );
}
