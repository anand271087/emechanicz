import { describe, expect, it } from "vitest";
import type { DetailedDefaults, DetailedFields } from "../../lib/types";
import { emptyDetails, switchFormat } from "./formatLogic";

const contact = { name: "", mobile: "", email: "" };
const defaults: DetailedDefaults = {
  cover_address: "Emechanicz", introduction: "Intro {customer}", overview: "", deliverables: [],
  terms: ["All prices in {currency}", "Net 30"], order_address: "Addr",
  sales_contact: { name: "Mrs. Ramya", mobile: "1", email: "s@e.com" }, technical_contact: contact,
  bank_details: ["SBI"], terms_after: ["Validity 30 days"], closing: "Thanks", project_title: "",
};
const standardTerms = ["Delivery: 3-4 Weeks", "Payment Terms: Net 30 Days"];

describe("switchFormat", () => {
  it("fills empty Detailed sections from the defaults and swaps untouched standard terms", () => {
    const r = switchFormat({ terms: standardTerms, details: emptyDetails() }, "detailed", standardTerms, defaults);
    expect(r.details.introduction).toBe("Intro {customer}");
    expect(r.details.sales_contact.name).toBe("Mrs. Ramya");
    expect(r.details.bank_details).toEqual(["SBI"]);
    expect(r.terms).toEqual(["All prices in {currency}", "Net 30"]);
    expect("cover_address" in r.details).toBe(false);
  });

  it("keeps details and terms the user already edited", () => {
    const mine: DetailedFields = { ...emptyDetails(), project_title: "FX-100", introduction: "My intro" };
    const r = switchFormat({ terms: ["My own term"], details: mine }, "detailed", standardTerms, defaults);
    expect(r.details.introduction).toBe("My intro");
    expect(r.terms).toEqual(["My own term"]);
  });

  it("switching back to Standard restores standard terms only if Detailed ones were untouched", () => {
    expect(switchFormat({ terms: defaults.terms, details: emptyDetails() }, "standard", standardTerms, defaults).terms)
      .toEqual(standardTerms);
    expect(switchFormat({ terms: ["Edited"], details: emptyDetails() }, "standard", standardTerms, defaults).terms)
      .toEqual(["Edited"]);
  });
});
