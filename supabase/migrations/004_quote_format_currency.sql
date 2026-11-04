-- Quotation format (one-page Standard or 3-page Detailed proposal) and currency per quote.
alter table quotes add column if not exists format text not null default 'standard'
  check (format in ('standard', 'detailed'));
alter table quotes add column if not exists currency text not null default 'INR'
  check (currency in ('INR', 'USD'));
-- Detailed-only fields: project_title, introduction, overview, deliverables[], order_address,
-- sales_contact{}, technical_contact{}, bank_details[], terms_after[], closing.
alter table quotes add column if not exists details jsonb not null default '{}';

-- Text placeholders {customer}, {project} and {currency} are filled in when the document is made.
insert into app_settings (key, value) values ('detailed_defaults', '{
  "cover_address": "Emechanicz Test Solutions Pvt Ltd\nNo.190/3, Kalkere Village ,1st Block,\nAkshaya Nagar, Ramamurthy Nagar\n5th cross , Bangalore\nM: +91 99805 92929 | 9844561185",
  "introduction": "This document has been prepared in response to the enquiry from {customer} for Functional Test Fixture development for {project}.\n\nEmechanicz is pleased to respond to the requirements issued by {customer} and to propose a fixture based on extensive experience of Fixture fabrication.\n\nEmechanicz believe this proposal will fully comply with the {customer} specification and looks forward to being able to partner with {customer} to fulfil their requirements.",
  "overview": "",
  "terms": [
    "All prices are quoted in {currency} unless otherwise stated.",
    "Delivery: Based on the availability of raw materials and need to agree from date of PO confirmation.",
    "GST @ 18% Tax will be extra as per the government rules",
    "Payment Terms: Net 30 Days",
    "Carriage: Delivery to {customer}",
    "Mode of Payment: Through ECS Transfer/Cheque. Order to be placed on:"
  ],
  "order_address": "Emechanicz Test Solutions Pvt Ltd\nNo.190/3, Kalkere Village ,1st Block, Akshaya Nagar, Ramamurthy Nagar, Bengaluru-560016.",
  "sales_contact": {"name": "Mrs. Ramya", "mobile": "99805 92929", "email": "sales@emechanicz.com"},
  "technical_contact": {"name": "", "mobile": "", "email": ""},
  "bank_details": [
    "Name of the Bank: (set in Settings)",
    "Account Holder(s) Name: (set in Settings)",
    "Bank''s Branch: (set in Settings)",
    "Bank Account number: (set in Settings)",
    "Account Type: (set in Settings)",
    "IFSC CODE: (set in Settings)"
  ],
  "terms_after": [
    "Purchase Order: Purchase order should be to the address shown above",
    "Validity of quotation: 30 Days from the date of proposal.",
    "Acceptance Criteria: Acceptance tests to be completed within week to two from the delivery of the material to {customer}.",
    "Force Majeure: Neither Party shall be liable to the other for any delay or failure of performance of their respective obligations hereunder, cause by fire, floods, acts of God, act of public enemy, wars, insurrections, riots, staff disturbances, strikes, sabotage, any law, ordinance, order, actions or regulations of the government of the parties, or any other agencies thereof or other reasons beyond its control."
  ],
  "closing": "If you require any further information / clarification, please feel free to contact us. Thanking you and assuring you of our best services at all the times."
}')
on conflict (key) do nothing;
