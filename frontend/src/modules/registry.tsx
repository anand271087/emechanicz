import type { ReactNode } from "react";

/** Module keys an admin can grant per team member. Keep in step with MODULE_KEYS in backend/app/deps.py. */
export type ModuleKey =
  | "quotations" | "pursuits" | "purchase_orders" | "customer_pos" | "inventory" | "delivery_challans" | "manufacturing"
  | "documents" | "subvendor_projects" | "projects" | "leave" | "tasks" | "dashboard";

export const MODULE_GROUPS = ["Sales", "Purchase", "Manufacturing", "Operations", "People", "Admin"] as const;
export type ModuleGroup = (typeof MODULE_GROUPS)[number];

/**
 * A page shown on the home grid and in the navigation. Add a new module here and give it a route in App.tsx.
 * `access`: shown to anyone granted one of these keys; omit for every signed-in member.
 * `ready: false` puts a "Coming soon" page at `path` until the module is built.
 */
export interface CrmModule {
  path: string;
  label: string;
  description: string;
  icon: ReactNode;
  group: ModuleGroup;
  access?: ModuleKey[];
  adminOnly?: boolean;
  ready: boolean;
  /** Left out of the sidebar and phone tabs (reached from the home screen icons instead). */
  hideInNav?: boolean;
  /** Shown under this module in the sidebar (and inside its home card) when the member can open both. */
  parent?: string;
}

/** Names shown next to the access checkboxes in Settings → Team members. */
export const ACCESS_LABELS: Record<ModuleKey, string> = {
  quotations: "Quotations",
  pursuits: "New Requirement (enquiries to quote)",
  customer_pos: "Customer POs",
  purchase_orders: "Vendor Purchase Orders",
  subvendor_projects: "Vendor Projects",
  inventory: "Inventory",
  delivery_challans: "Delivery Challans",
  manufacturing: "Manufacturing (run CNC & Lathe jobs)",
  projects: "Project Tracking",
  documents: "Document Studio",
  leave: "Leave",
  tasks: "Daily Tasks & Time",
  dashboard: "Dashboard (all figures)",
};

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
    strokeLinejoin="round" className="size-5" aria-hidden="true"><path d={d} /></svg>
);

export const HOME_ICON = icon("M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5");

export const MODULES: CrmModule[] = [
  { path: "/pursuits", label: "New Requirement", group: "Sales", access: ["pursuits"], ready: true,
    description: "Customer enquiries step by step: requirements, go / no-go, concept drawing, BOM and pricing, quote, follow-up, won or lost.",
    icon: icon("M3 12h4l3-8 4 16 3-8h4") },
  { path: "/quotes", label: "Quotations", group: "Sales", access: ["quotations"], ready: true, parent: "/pursuits",
    description: "Create, download and email quotations.",
    icon: icon("M7 3h7l5 5v13H7zM14 3v5h5M10 12h6M10 16h6") },
  { path: "/customer-pos", label: "Customer POs", group: "Sales", access: ["customer_pos"], ready: true,
    description: "Purchase orders received from customers: upload and download the PO files, see what we bought for each.",
    icon: icon("M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4") },
  { path: "/customers", label: "Customer list", group: "Sales", ready: true, hideInNav: true,
    access: ["quotations", "pursuits", "customer_pos", "delivery_challans", "projects"],
    description: "Customer companies and contacts.",
    icon: icon("M4 21V7l8-4 8 4v14M9 21v-6h6v6M9 10h.01M15 10h.01") },
  { path: "/items", label: "Items", group: "Sales", access: ["quotations"], ready: true,
    description: "Saved item descriptions for quotations.",
    icon: icon("M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4") },

  { path: "/purchase-orders", label: "Vendor Purchase Orders", group: "Purchase", access: ["purchase_orders"], ready: true,
    description: "Purchase orders to vendors: approval, PDF, email, goods received and payments.",
    icon: icon("M3 4h2l2.4 11h11.2L21 7H6.2M9 20h.01M18 20h.01") },
  { path: "/vendors", label: "Vendor list", group: "Purchase", access: ["purchase_orders"], ready: true,
    description: "Companies we buy from: GSTIN, contact, payment terms, bank details; upload from Excel.",
    icon: icon("M3 9l1.5-5h15L21 9M3 9h18v1.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8M10 21v-5h4v5") },
  { path: "/subvendor-projects", label: "Vendor Projects", group: "Purchase", access: ["subvendor_projects"],
    ready: true, description: "Work given to vendors: designs, parts and quantities, due dates and progress.",
    icon: icon("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8") },

  { path: "/material-requests", label: "Material Requests", group: "Purchase", ready: true,
    description: "Ask for parts or consumables for a project; buyers see one Items to be procured list.",
    icon: icon("M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2M12 11v6M9 14h6") },

  { path: "/manufacturing/cnc", label: "CNC", group: "Manufacturing", ready: true,
    description: "Parts to be made on the CNC: customer, project, material, size, quantity, program files and status.",
    icon: icon("M4 4h16v12H4zM8 20h8M12 16v4M9 8v4M9 10h6M15 8v4") },
  { path: "/manufacturing/lathe", label: "Lathe", group: "Manufacturing", ready: true,
    description: "Turned parts for the design and assembly teams: material, size, quantity, drawings and status.",
    icon: icon("M3 9h4v6H3zM7 11h12M7 13h12M19 10l2 2-2 2M10 8v8") },
  { path: "/manufacturing/materials", label: "Materials", group: "Manufacturing", access: ["manufacturing", "inventory"], ready: true,
    description: "Boards and bars used on the CNC and Lathe, picked when a job is raised.",
    icon: icon("M3 8l9-4 9 4-9 4zM3 8v8l9 4 9-4V8M12 12v8") },

  { path: "/inventory", label: "Inventory", group: "Operations", access: ["inventory"], ready: true,
    description: "Stock items and on hand: PO goods received add, outward DCs and issues to projects take out; low-stock flags.",
    icon: icon("M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8") },
  { path: "/delivery-challans", label: "Delivery Challans", group: "Operations", access: ["delivery_challans"],
    ready: true, description: "Outward and inward delivery notes: returnable or not, PDF with our logo, reference files on inward.",
    icon: icon("M1 4h14v12H1zM15 9h4l4 4v3h-8M5.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z") },
  { path: "/projects", label: "Project Tracking", group: "Operations", access: ["projects"], ready: true,
    description: "Customer jobs: products, stage by stage, who's working on what, by person and by day.",
    icon: icon("M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9") },
  { path: "/documents", label: "Document Studio", group: "Operations", access: ["documents"], ready: true,
    description: "Reference documents: Standard Documents (Word/PDF) and Program Files in a folder per customer.",
    icon: icon("M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z") },

  { path: "/my-work", label: "My work", group: "People", ready: true,
    description: "Your project stages, today's tasks and hours, projects you completed, your leave and material requests.",
    icon: icon("M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z") },
  { path: "/leave", label: "Leave", group: "People", access: ["leave"], ready: true,
    description: "Apply for leave on a calendar, see balances and who's away; admins approve.",
    icon: icon("M8 2v4M16 2v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 15l2 2 4-4") },

  { path: "/people", label: "ETS People", group: "People", adminOnly: true, ready: true,
    description: "Everyone who works here: team, contact, birthday, emergency contact, joining date; upload from Excel.",
    icon: icon("M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75") },

  { path: "/tasks", label: "Daily Tasks", group: "People", access: ["tasks"], ready: true,
    description: "Tasks for the day or week, ticked off with hours logged; managers see who has filled in their day.",
    icon: icon("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2") },

  { path: "/dashboard", label: "Dashboard", group: "Admin", access: ["dashboard"], ready: true,
    description: "Quotations, customer and vendor POs, vendor projects and leave: charts, trends and details.",
    icon: icon("M4 20V10M10 20V4M16 20v-7M22 20H2") },
  { path: "/settings", label: "Settings", group: "Admin", ready: true,
    description: "Company details, defaults and team members.",
    icon: icon("M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z") },
];

/** Whether a member with these granted modules may open `m`. Admins may open everything. */
export function canOpen(m: CrmModule, isAdmin: boolean, granted: readonly string[]): boolean {
  if (isAdmin) return true;
  if (m.adminOnly) return false;
  return !m.access || m.access.some((k) => granted.includes(k));
}

/** The module whose path is `path` or a parent of it (e.g. /quotes/123/edit → Quotations). */
export function moduleFor(path: string): CrmModule | undefined {
  return MODULES.find((m) => path === m.path || path.startsWith(`${m.path}/`));
}
