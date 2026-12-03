import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import ModuleGate from "./components/ModuleGate";
import { Spinner, ToastProvider } from "./components/ui";
import { AuthProvider, useAuth } from "./lib/auth";
import Customers from "./modules/customers/Customers";
import Dashboard from "./modules/dashboard/Dashboard";
import Items from "./modules/items/Items";
import CostSheet from "./modules/quotations/CostSheet";
import ImportQuotes from "./modules/quotations/ImportQuotes";
import QuoteBuilder from "./modules/quotations/QuoteBuilder";
import QuoteList from "./modules/quotations/QuoteList";
import QuotePreview from "./modules/quotations/QuotePreview";
import { MODULES } from "./modules/registry";
import Settings from "./modules/settings/Settings";
import Home from "./pages/Home";
import Login from "./pages/Login";

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (loading) return <Spinner />;
  return session ? children : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<RequireAuth><Layout /></RequireAuth>}>
              <Route index element={<Home />} />
              <Route element={<ModuleGate />}>
                <Route path="/quotes" element={<QuoteList />} />
                <Route path="/quotes/new" element={<QuoteBuilder />} />
                <Route path="/quotes/import" element={<ImportQuotes />} />
                <Route path="/quotes/:id" element={<QuotePreview />} />
                <Route path="/quotes/:id/edit" element={<QuoteBuilder />} />
                <Route path="/quotes/:id/pricing" element={<CostSheet />} />
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/customers" element={<Customers />} />
                <Route path="/items" element={<Items />} />
                <Route path="/settings" element={<Settings />} />
                {/* Modules not built yet: ModuleGate shows their "Coming soon" page. */}
                {MODULES.filter((m) => !m.ready).map((m) => (
                  <Route key={m.path} path={`${m.path}/*`} element={null} />
                ))}
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
