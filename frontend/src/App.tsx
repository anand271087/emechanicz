import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import ModuleGate from "./components/ModuleGate";
import { Spinner, ToastProvider } from "./components/ui";
import { AuthProvider, useAuth } from "./lib/auth";
import Customers from "./modules/customers/Customers";
import Dashboard from "./modules/dashboard/Dashboard";
import ImportProjects from "./modules/projects/ImportProjects";
import ProjectForm from "./modules/projects/ProjectForm";
import ProjectList from "./modules/projects/ProjectList";
import ProjectView from "./modules/projects/ProjectView";
import Tasks from "./modules/tasks/Tasks";
import MaterialRequests from "./modules/materials/MaterialRequests";
import MyWork from "./modules/mywork/MyWork";
import Inventory from "./modules/inventory/Inventory";
import StockItemPage from "./modules/inventory/StockItemPage";
import Items from "./modules/items/Items";
import CostSheet from "./modules/quotations/CostSheet";
import ImportQuotes from "./modules/quotations/ImportQuotes";
import QuoteBuilder from "./modules/quotations/QuoteBuilder";
import QuoteList from "./modules/quotations/QuoteList";
import QuotePreview from "./modules/quotations/QuotePreview";
import POBuilder from "./modules/purchase-orders/POBuilder";
import POList from "./modules/purchase-orders/POList";
import POView from "./modules/purchase-orders/POView";
import Vendors from "./modules/purchase-orders/Vendors";
import ImportPOs from "./modules/purchase-orders/ImportPOs";
import Leave from "./modules/people/Leave";
import People from "./modules/people/People";
import PursuitForm from "./modules/pursuits/PursuitForm";
import PursuitList from "./modules/pursuits/PursuitList";
import PursuitView from "./modules/pursuits/PursuitView";
import VPForm from "./modules/vendor-projects/VPForm";
import VPList from "./modules/vendor-projects/VPList";
import VPView from "./modules/vendor-projects/VPView";
import CustomerPOList from "./modules/customer-pos/CustomerPOList";
import CustomerPOView from "./modules/customer-pos/CustomerPOView";
import DCBuilder from "./modules/delivery-challans/DCBuilder";
import DCList from "./modules/delivery-challans/DCList";
import DCView from "./modules/delivery-challans/DCView";
import DocumentStudio, { DocActivity, ProgramFolder, ProgramFolders, StandardDocuments, StandardFolder } from "./modules/documents/DocumentStudio";
import Jobs from "./modules/manufacturing/Jobs";
import JobPage from "./modules/manufacturing/JobPage";
import Materials from "./modules/manufacturing/Materials";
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
                <Route path="/purchase-orders" element={<POList />} />
                <Route path="/purchase-orders/new" element={<POBuilder />} />
                <Route path="/purchase-orders/import" element={<ImportPOs />} />
                <Route path="/leave" element={<Leave />} />
                <Route path="/tasks" element={<Tasks />} />
                <Route path="/material-requests" element={<MaterialRequests />} />
                <Route path="/manufacturing/materials" element={<Materials />} />
                <Route path="/manufacturing/:machine" element={<Jobs />} />
                <Route path="/manufacturing/:machine/:id" element={<JobPage />} />
                <Route path="/my-work" element={<MyWork />} />
                <Route path="/inventory" element={<Inventory />} />
                <Route path="/inventory/:id" element={<StockItemPage />} />
                <Route path="/projects" element={<ProjectList />} />
                <Route path="/projects/new" element={<ProjectForm />} />
                <Route path="/projects/import" element={<ImportProjects />} />
                <Route path="/projects/:id" element={<ProjectView />} />
                <Route path="/projects/:id/edit" element={<ProjectForm />} />
                <Route path="/people" element={<People />} />
                <Route path="/pursuits" element={<PursuitList />} />
                <Route path="/pursuits/new" element={<PursuitForm />} />
                <Route path="/pursuits/:id" element={<PursuitView />} />
                <Route path="/pursuits/:id/edit" element={<PursuitForm />} />
                <Route path="/subvendor-projects" element={<VPList />} />
                <Route path="/subvendor-projects/new" element={<VPForm />} />
                <Route path="/subvendor-projects/:id" element={<VPView />} />
                <Route path="/subvendor-projects/:id/edit" element={<VPForm />} />
                <Route path="/vendors" element={<Vendors />} />
                <Route path="/purchase-orders/vendors" element={<Navigate to="/vendors" replace />} />
                <Route path="/customer-pos" element={<CustomerPOList />} />
                <Route path="/customer-pos/:id" element={<CustomerPOView />} />
                <Route path="/delivery-challans" element={<DCList />} />
                <Route path="/delivery-challans/new" element={<DCBuilder />} />
                <Route path="/delivery-challans/:id" element={<DCView />} />
                <Route path="/delivery-challans/:id/edit" element={<DCBuilder />} />
                <Route path="/documents" element={<DocumentStudio />} />
                <Route path="/documents/standard" element={<StandardDocuments />} />
                <Route path="/documents/standard/:id" element={<StandardFolder />} />
                <Route path="/documents/activity" element={<DocActivity />} />
                <Route path="/documents/program" element={<ProgramFolders />} />
                <Route path="/documents/program/:id" element={<ProgramFolder />} />
                <Route path="/purchase-orders/:id" element={<POView />} />
                <Route path="/purchase-orders/:id/edit" element={<POBuilder />} />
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
