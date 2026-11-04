import type { DetailedDefaults, DetailedFields, QuoteFormat } from "../../lib/types";

const contact = () => ({ name: "", mobile: "", email: "" });

export const emptyDetails = (): DetailedFields => ({
  project_title: "", introduction: "", overview: "", deliverables: [], order_address: "",
  sales_contact: contact(), technical_contact: contact(), bank_details: [], terms_after: [], closing: "",
});

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** True when nothing Detailed-specific has been filled in yet. */
const untouched = (d: DetailedFields) =>
  !d.project_title && !d.introduction && !d.overview && !d.deliverables.length && !d.order_address &&
  !d.bank_details.length && !d.terms_after.length && !d.closing && !d.sales_contact.name && !d.technical_contact.name;

/**
 * Terms and Detailed sections after switching format: fill blanks from the Detailed defaults and swap
 * the terms list only when it still holds the other format's defaults, so nothing typed is lost.
 */
export function switchFormat(
  current: { terms: string[]; details: DetailedFields },
  to: QuoteFormat,
  standardTerms: string[],
  defaults: DetailedDefaults | undefined,
): { terms: string[]; details: DetailedFields } {
  if (!defaults) return current;
  if (to === "detailed") {
    const { cover_address: _cover, terms: detailedTerms, ...fields } = defaults;
    const details = untouched(current.details) ? { ...emptyDetails(), ...fields } : current.details;
    const terms = !current.terms.length || same(current.terms, standardTerms) ? detailedTerms : current.terms;
    return { terms, details };
  }
  return { terms: same(current.terms, defaults.terms) ? standardTerms : current.terms, details: current.details };
}
