import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { canOpen, MODULE_GROUPS, MODULES } from "../modules/registry";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Landing page after sign-in: a tile for every module this member may open, grouped by area. */
export default function Home() {
  const { session, isAdmin, modules } = useAuth();
  const name = (session?.user.user_metadata?.name as string | undefined)?.trim();
  const open = MODULES.filter((m) => canOpen(m, isAdmin, modules));

  return (
    <div>
      <h1 className="text-2xl font-bold leading-tight text-navy">
        {greeting(new Date().getHours())}{name ? `, ${name}` : ""}
      </h1>
      <p className="mt-1 text-muted">Pick a module to get started.</p>

      {MODULE_GROUPS.map((group) => {
        const tiles = open.filter((m) => m.group === group);
        if (!tiles.length) return null;
        return (
          <section key={group} className="mt-7">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted">{group}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {tiles.map((m) => (
                <Link key={m.path} to={m.path}
                  className="group flex flex-col rounded-lg border border-line bg-white p-4 transition
                    hover:border-navy hover:shadow-sm">
                  <span className="flex items-start justify-between gap-2">
                    <span className="grid size-10 place-items-center rounded-md bg-fixture-soft text-navy
                      group-hover:bg-navy group-hover:text-white">{m.icon}</span>
                    {!m.ready && (
                      <span className="rounded-full bg-draft-soft px-2 py-0.5 text-xs font-medium text-draft">
                        Coming soon
                      </span>
                    )}
                  </span>
                  <span className="mt-3 font-semibold text-navy">{m.label}</span>
                  <span className="mt-0.5 text-sm text-muted">{m.description}</span>
                </Link>
              ))}
            </div>
          </section>
        );
      })}

      {!open.length && (
        <p className="mt-8 rounded-lg border border-dashed border-line bg-white p-6 text-center text-muted">
          You haven't been given any modules yet. Ask your admin.
        </p>
      )}
    </div>
  );
}
