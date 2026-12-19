import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { canOpen, MODULES, type CrmModule } from "../modules/registry";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

interface Card {
  path: string;
  title: string;
  tagline: string;
  /** First link, to the module itself. */
  open: string;
  action?: { label: string; path: string };
  /** Related pages shown as small links under the buttons. */
  links?: string[];
  /** Colour of the icon. */
  tint: string;
}

/** The big cards, in order. Pages not listed here are reached through a card's links or the icons. */
const CARDS: Card[] = [
  { path: "/pursuits", title: "New Requirement", tagline: "From enquiry to quote to order, step by step.", open: "All enquiries",
    action: { label: "New enquiry", path: "/pursuits/new" }, tint: "text-[#8e44ad]" },
  { path: "/quotes", title: "Quotation", tagline: "Price it. Send it. Win the order.", open: "All quotations",
    action: { label: "New quotation", path: "/quotes/new" }, links: ["/customers", "/items"],
    tint: "text-[#2f6fb3]" },
  { path: "/purchase-orders", title: "PO Generation", tagline: "Raise vendor POs. Keep their quotes with them.", open: "All vendor POs",
    action: { label: "New vendor PO", path: "/purchase-orders/new" }, links: ["/purchase-orders/new?step=quote", "/purchase-orders/import"],
    tint: "text-[#e09a1f]" },
  { path: "/subvendor-projects", title: "Vendor Projects", tagline: "Work given to vendors: designs, quantities, due dates.", open: "All vendor projects",
    action: { label: "New vendor project", path: "/subvendor-projects/new" }, tint: "text-[#17a589]" },
  { path: "/manufacturing/cnc", title: "Manufacturing", tagline: "CNC and lathe jobs for design and assembly.", open: "CNC",
    links: ["/manufacturing/lathe", "/manufacturing/materials"], tint: "text-[#c0392b]" },
  { path: "/inventory", title: "Inventory", tagline: "Stock in, stock out. Always current.", open: "Stock list", tint: "text-[#7d5fd6]" },
  { path: "/delivery-challans", title: "Delivery Challan", tagline: "Goods out and in, with the right paperwork.", open: "All delivery challans",
    action: { label: "New outward DC", path: "/delivery-challans/new?direction=outward" }, links: ["/delivery-challans/new?direction=inward"],
    tint: "text-[#d35400]" },
  { path: "/projects", title: "Project Tracking", tagline: "Every job, from customer PO to delivery.", open: "All projects",
    action: { label: "New project", path: "/projects/new" }, links: ["/projects?view=resources", "/projects?view=day"],
    tint: "text-[#2e86c1]" },
];

/** Small round icons at the top right. */
const ICONS = ["/my-work", "/material-requests", "/customer-pos", "/documents", "/leave", "/tasks", "/dashboard", "/settings"];

/** The Add new / View existing menu: [list page, "new" label]. */
const ADD_VIEW: [string, string][] = [["/customers", "New customer"], ["/vendors", "New vendor"], ["/people", "New ETS person"]];

const EXTRA_LINKS: Record<string, string> = { "/projects?view=resources": "Who's on what", "/projects?view=day": "Day view", "/delivery-challans/new?direction=inward": "New inward DC", "/purchase-orders/new?step=quote": "Upload vendor quote",
  "/purchase-orders/import": "Upload old POs" };

interface MenuLink { path: string; label: string }

/** The "+" icon: a small menu to add a new customer, vendor or person, or open their lists. */
function AddMenu({ adds, views }: { adds: MenuLink[]; views: MenuLink[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title="Add a new customer, vendor or person, or view the lists"
        className="group flex w-[5rem] flex-col items-center gap-1 rounded-xl py-1 text-center">
        <span className={`grid size-11 place-items-center rounded-full border shadow-sm transition ${open ? "border-navy bg-navy text-white"
          : "border-line bg-white text-navy group-hover:border-navy group-hover:bg-navy group-hover:text-white"}`}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-5" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </span>
        <span className="text-[11px] font-medium leading-tight text-muted group-hover:text-navy">Add new / View existing</span>
      </button>
      {open && (
        <div role="menu" className="absolute left-0 z-20 mt-1 w-52 overflow-hidden rounded-lg border border-line bg-white py-1 shadow-lg">
          {([["Add new", adds], ["View existing", views]] as const).map(([title, list]) => list.length > 0 && (
            <div key={title} role="group" aria-label={title} className="py-1 [&+&]:border-t [&+&]:border-line">
              <p className="px-4 pt-1 pb-0.5 text-[11px] font-semibold tracking-wide text-muted uppercase">{title}</p>
              {list.map((i) => (
                <Link key={i.path} role="menuitem" to={i.path} className="block px-4 py-1.5 text-sm font-medium text-navy hover:bg-paper">{i.label}</Link>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Landing page after sign-in: large module cards plus quick icons, showing only what this member may open. */
export default function Home() {
  const { session, isAdmin, modules } = useAuth();
  const name = (session?.user.user_metadata?.name as string | undefined)?.trim();
  const find = (path: string) => MODULES.find((m) => m.path === path);
  const allowed = (m: CrmModule | undefined): m is CrmModule => !!m && canOpen(m, isAdmin, modules);
  const cards = CARDS.filter((c) => allowed(find(c.path)));
  const icons = ICONS.map(find).filter(allowed);
  const lists = ADD_VIEW.map(([path, label]) => ({ path, label, m: find(path) })).filter((x) => allowed(x.m));
  const adds = lists.map((x) => ({ path: `${x.path}?new=1`, label: x.label }));
  const views = lists.map((x) => ({ path: x.path, label: x.m!.label }));

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-navy">
            {greeting(new Date().getHours())}{name ? `, ${name}` : ""}
          </h1>
          <p className="mt-1 text-muted">What are we working on today?</p>
        </div>
        {(icons.length > 0 || adds.length > 0) && (
          <nav aria-label="Quick links" className="flex flex-wrap gap-1 sm:gap-2">
            {adds.length > 0 && <AddMenu adds={adds} views={views} />}
            {icons.map((m) => (
              <Link key={m.path} to={m.path} title={m.ready ? m.label : `${m.label} (coming soon)`}
                className="group flex w-[4.25rem] flex-col items-center gap-1 rounded-xl py-1 text-center">
                <span className="relative grid size-11 place-items-center rounded-full border border-line bg-white text-navy
                  shadow-sm transition group-hover:border-navy group-hover:bg-navy group-hover:text-white">
                  {m.icon}
                  {!m.ready && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-white bg-draft" />}
                </span>
                <span className="text-[11px] font-medium leading-tight text-muted group-hover:text-navy">{m.label}</span>
              </Link>
            ))}
          </nav>
        )}
      </div>

      {/* Plain white cards, three across on wide screens. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <HomeCard key={c.path} card={c} module={find(c.path)!}
            links={(c.links ?? []).flatMap((p) => {
              const m = find(p);
              if (m) return allowed(m) ? [{ path: p, label: m.label }] : [];
              return EXTRA_LINKS[p] ? [{ path: p, label: EXTRA_LINKS[p] }] : [];
            })} />
        ))}
      </div>

      {cards.length === 0 && icons.length === 0 && (
        <p className="mt-8 rounded-2xl border border-dashed border-line bg-white p-6 text-center text-muted">
          You haven't been given any modules yet. Ask your admin.
        </p>
      )}
    </div>
  );
}

function HomeCard({ card, module: m, links }:
  { card: Card; module: CrmModule; links: { path: string; label: string }[] }) {
  const rows = m.ready
    ? [{ path: m.path, label: card.open },
       ...(card.action ? [card.action] : []), ...links]
    : links;
  return (
    <section className="group relative flex h-60 overflow-hidden flex-col rounded-2xl border border-line bg-white p-6
      transition hover:border-navy/40 hover:shadow-md">
      <span aria-hidden="true" className={`grid size-14 shrink-0 place-items-center rounded-full bg-paper ${card.tint}
        [&_svg]:size-7 [&_svg]:stroke-[1.75]`}>
        {m.icon}
      </span>
      <h2 className="mt-3 flex items-center gap-2 text-2xl font-bold tracking-tight text-ink">
        <Link to={m.path} className="hover:text-navy">{card.title}</Link>
        {!m.ready && <span className="rounded-full bg-draft-soft px-2 py-0.5 text-xs font-semibold text-draft">Coming soon</span>}
      </h2>
      <p className="mt-1 text-sm text-muted">{card.tagline}</p>
      {rows.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[15px]">
          {rows.map((r) => (
            <li key={r.path}>
              <Link to={r.path} className="text-muted transition hover:text-navy hover:underline">{r.label}</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
