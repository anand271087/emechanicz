import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { canOpen, moduleFor } from "../modules/registry";
import { EmptyState, PageHeader } from "./ui";

/** Sends members home when they open a module they weren't given; shows "Coming soon" for unbuilt ones. */
export default function ModuleGate() {
  const { pathname } = useLocation();
  const { isAdmin, modules } = useAuth();
  const m = moduleFor(pathname);
  if (!m) return <Outlet />;
  if (!canOpen(m, isAdmin, modules)) return <Navigate to="/" replace />;
  if (m.ready) return <Outlet />;
  return (
    <div>
      <PageHeader title={m.label} />
      <EmptyState title="Coming soon" body={m.description}
        action={<Link to="/" className="font-medium text-navy hover:underline">Back to home</Link>} />
    </div>
  );
}
