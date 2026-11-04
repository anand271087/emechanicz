import { Button } from "../../components/ui";
import ListEditor from "./ListEditor";

export default function TermsEditor({ terms, onChange, onReset, startAt = 1, hint }:
  { terms: string[]; onChange: (t: string[]) => void; onReset?: () => void; startAt?: number; hint?: string }) {
  return (
    <ListEditor items={terms} onChange={onChange} noun="term" marker={(i) => String(startAt + i)} labelStart={startAt}
      hint={hint ?? "Extra lines inside a term print in bold, like the order address."}
      extraAction={onReset && <Button type="button" variant="ghost" onClick={onReset}>Reset to default terms</Button>} />
  );
}
