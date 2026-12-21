import React, { Suspense } from 'react';
import { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazyPage } from '@/lib/appUpdate';
import { rememberRoute } from '@/lib/persistedState';
import { UpdateReadyBanner } from '@/components/UpdateReadyBanner';
import { AuthContext, useAuthProvider, useAuth } from '@/hooks/useAuth';
import { hasAgentRole, type AgentRole } from '@/lib/accessControl';
import Layout from '@/components/Layout';
import { ToastProvider } from '@/components/ui/toast';
const LoginPage = lazyPage(() => import('@/pages/LoginPage'));
const RegisterPage = lazyPage(() => import('@/pages/RegisterPage'));
const DashboardPage = lazyPage(() => import('@/pages/DashboardPage'));
const CustomerListPage = lazyPage(() => import('@/pages/customers/CustomerListPage'));
const CustomerFormPage = lazyPage(() => import('@/pages/customers/CustomerFormPage'));
const CustomerDetailPage = lazyPage(() => import('@/pages/customers/CustomerDetailPage'));
const ProductListPage = lazyPage(() => import('@/pages/products/ProductListPage'));
const ProductFormPage = lazyPage(() => import('@/pages/products/ProductFormPage'));
const PricingPage = lazyPage(() => import('@/pages/products/PricingPage'));
const SubscriptionListPage = lazyPage(() => import('@/pages/subscriptions/SubscriptionListPage'));
const SubscriptionFormPage = lazyPage(() => import('@/pages/subscriptions/SubscriptionFormPage'));
const DailyOperationsPage = lazyPage(() => import('@/pages/orders/DailyOperationsPage'));
const OrderMilkSummaryPage = lazyPage(() => import('@/pages/orders/OrderMilkSummaryPage'));
const MilkCollectionPage = lazyPage(() => import('@/pages/milk-collections/MilkCollectionPage'));
const VillageCollectionDetailPage = lazyPage(() => import('@/pages/milk-collections/VillageCollectionDetailPage'));
const VillageCollectionsOverviewPage = lazyPage(() => import('@/pages/milk-collections/VillageCollectionsOverviewPage'));
const AgentVillageCollectionPage = lazyPage(() => import('@/pages/milk-collections/AgentVillageCollectionPage'));
const CollectionRoutesPage = lazyPage(() => import('@/pages/milk-collections/CollectionRoutesPage'));
const FarmerMilkReportPage = lazyPage(() => import('@/pages/milk-collections/FarmerMilkReportPage'));
const TotalCollectionsPage = lazyPage(() => import('@/pages/milk-collections/TotalCollectionsPage'));
const BillingCollectionReviewPage = lazyPage(() => import('@/pages/milk-collections/BillingCollectionReviewPage'));
const DeliveryManifestPage = lazyPage(() => import('@/pages/delivery/DeliveryManifestPage'));
const RouteListPage = lazyPage(() => import('@/pages/routes/RouteListPage'));
const RouteFormPage = lazyPage(() => import('@/pages/routes/RouteFormPage'));
const RouteMapPage = lazyPage(() => import('@/pages/routes/RouteMapPage'));
const LiveVehicleTrackingPage = lazyPage(() => import('@/pages/tracking/LiveVehicleTrackingPage'));
const InvoiceListPage = lazyPage(() => import('@/pages/billing/InvoiceListPage'));
const InvoiceDetailPage = lazyPage(() => import('@/pages/billing/InvoiceDetailPage'));
const OutstandingPage = lazyPage(() => import('@/pages/payments/OutstandingPage'));
const PaymentFormPage = lazyPage(() => import('@/pages/payments/PaymentFormPage'));
const PaymentHistoryPage = lazyPage(() => import('@/pages/payments/PaymentHistoryPage'));
const CustomerLedgerPage = lazyPage(() => import('@/pages/ledger/CustomerLedgerPage'));
const ReportsDashboardPage = lazyPage(() => import('@/pages/reports/ReportsDashboardPage'));
const DailyDeliveryReportPage = lazyPage(() => import('@/pages/reports/DailyDeliveryReportPage'));
const RouteDeliveryReportPage = lazyPage(() => import('@/pages/reports/RouteDeliveryReportPage'));
const OutstandingReportPage = lazyPage(() => import('@/pages/reports/OutstandingReportPage'));
const RevenueReportPage = lazyPage(() => import('@/pages/reports/RevenueReportPage'));
const ProductSalesReportPage = lazyPage(() => import('@/pages/reports/ProductSalesReportPage'));
const MissedDeliveriesReportPage = lazyPage(() => import('@/pages/reports/MissedDeliveriesReportPage'));
const SubscriptionChangesReportPage = lazyPage(() => import('@/pages/reports/SubscriptionChangesReportPage'));
const InventoryPage = lazyPage(() => import('@/pages/inventory/InventoryPage'));
const UserListPage = lazyPage(() => import('@/pages/users/UserListPage'));
const UserFormPage = lazyPage(() => import('@/pages/users/UserFormPage'));
const NotificationsPage = lazyPage(() => import('@/pages/notifications/NotificationsPage'));
const AuditLogPage = lazyPage(() => import('@/pages/audit/AuditLogPage'));
const SettingsPage = lazyPage(() => import('@/pages/settings/SettingsPage'));
const AdminCollectionOverviewPage = lazyPage(() => import('@/pages/collections/AdminCollectionOverviewPage'));
const AgentRemittancePage = lazyPage(() => import('@/pages/collections/AgentRemittancePage'));
const AgentBalancesPage = lazyPage(() => import('@/pages/collections/AgentBalancesPage'));
const AgentCollectionDashboardPage = lazyPage(() => import('@/pages/collections/AgentCollectionDashboardPage'));
const PermissionMatrixPage = lazyPage(() => import('@/pages/settings/PermissionMatrixPage'));
const AgentsManagementPage = lazyPage(() => import('@/pages/collections/AgentsManagementPage'));

function RequireAuth({ children }: { children: React.ReactElement }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading...</div>;
  }
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function RedirectIfAuth({ children }: { children: React.ReactElement }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading...</div>;
  }
  if (user) return <Navigate to="/" replace />;
  return children;
}

function RequireRole({ role, children }: { role: string; children: React.ReactElement }) {
  const { user } = useAuth();
  if (user?.role !== role) return <Navigate to="/" replace />;
  return children;
}

/**
 * Only enforced for delivery_agent accounts — every other role reaches
 * this page via its own permission grant and has no field job roles.
 * Without this, a delivery-only agent could still
 * deep-link straight to a collection-only page (or vice versa) even
 * though the matching nav item is hidden for them (see Layout.tsx).
 */
function RequireAgentRole({ type, children }: { type: AgentRole; children: React.ReactElement }) {
  const { user } = useAuth();
  if (user?.role !== 'delivery_agent') return children;
  if (!hasAgentRole(user, type)) return <Navigate to="/" replace />;
  return children;
}

/**
 * A collection agent's "Milk Collection" destination is a direct, filter-
 * free view of their own assigned village(s) (AgentVillageCollectionPage) —
 * admins/super_admin/billing_staff keep the existing org-wide overview with
 * its date picker and village management, which a field agent doesn't need
 * and shouldn't be scoped-away-from-everything-else by.
 */
function MilkCollectionsLanding() {
  const { user } = useAuth();
  if (user?.role === 'delivery_agent') return <AgentVillageCollectionPage />;
  return <VillageCollectionsOverviewPage />;
}


declare const __BUILD_TIME__: string;

export default function App() {
  const auth = useAuthProvider();

  useEffect(() => {
    // Only records which build is running. It used to wipe every cache and
    // reload when the build changed — a second forced reload right after
    // the service worker's own update, which made the page visibly reopen
    // a few seconds after launch. The worker already drops outdated caches.
    localStorage.setItem('app-build', __BUILD_TIME__);
  }, []);

  // Remembered so the installed app can reopen here if the phone closes it
  // in the background (see resumeLastRoute in main.tsx).
  const location = useLocation();
  useEffect(() => {
    rememberRoute(location.pathname + location.search);
  }, [location.pathname, location.search]);

  return (
    <AuthContext.Provider value={auth}>
      <ToastProvider>
      <UpdateReadyBanner />
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-gray-500">Loading...</div>}><Routes>
        <Route path="/login" element={<RedirectIfAuth><LoginPage /></RedirectIfAuth>} />
        <Route path="/register" element={<RedirectIfAuth><RegisterPage /></RedirectIfAuth>} />
        <Route element={<RequireAuth><Layout /></RequireAuth>}>
          <Route index element={<DashboardPage />} />
          <Route path="customers" element={<CustomerListPage />} />
          <Route path="customers/new" element={<CustomerFormPage />} />
          <Route path="customers/:id" element={<CustomerDetailPage />} />
          <Route path="customers/:id/edit" element={<CustomerFormPage />} />
          <Route path="customers/:id/ledger" element={<CustomerLedgerPage />} />
          <Route path="products" element={<ProductListPage />} />
          <Route path="pricing" element={<PricingPage />} />
          <Route path="products/new" element={<ProductFormPage />} />
          <Route path="products/:id/edit" element={<ProductFormPage />} />
          <Route path="subscriptions" element={<SubscriptionListPage />} />
          <Route path="subscriptions/new" element={<SubscriptionFormPage />} />
          <Route path="subscriptions/:id/edit" element={<SubscriptionFormPage />} />
          <Route path="orders" element={<DailyOperationsPage />} />
          <Route path="orders/summary" element={<OrderMilkSummaryPage />} />
          <Route path="milk-collections" element={<RequireAgentRole type="collection"><MilkCollectionsLanding /></RequireAgentRole>} />
          <Route path="milk-collections/routes" element={<CollectionRoutesPage />} />
          <Route path="milk-collections/farmer-report" element={<FarmerMilkReportPage />} />
          <Route path="milk-collections/totals" element={<TotalCollectionsPage />} />
          <Route path="milk-collections/manage" element={<MilkCollectionPage />} />
          <Route path="milk-collections/billing-review" element={<BillingCollectionReviewPage />} />
          <Route path="milk-collections/:villageId" element={<RequireAgentRole type="collection"><VillageCollectionDetailPage /></RequireAgentRole>} />
          <Route path="deliveries" element={<RequireAgentRole type="delivery"><DeliveryManifestPage /></RequireAgentRole>} />
          <Route path="routes" element={<RouteListPage />} />
          <Route path="routes/map" element={<RouteMapPage />} />
          <Route path="tracking/live-gps" element={<LiveVehicleTrackingPage />} />
          <Route path="routes/new" element={<RouteFormPage />} />
          <Route path="routes/:id/edit" element={<RouteFormPage />} />
          <Route path="billing" element={<InvoiceListPage />} />
          <Route path="billing/:id" element={<InvoiceDetailPage />} />
          <Route path="payments" element={<OutstandingPage />} />
          <Route path="payments/history" element={<PaymentHistoryPage />} />
          <Route path="payments/new" element={<PaymentFormPage />} />
          <Route path="payments/:id/edit" element={<PaymentFormPage />} />
          <Route path="inventory" element={<InventoryPage />} />
          <Route path="reports" element={<ReportsDashboardPage />} />
          <Route path="reports/daily-delivery" element={<DailyDeliveryReportPage />} />
          <Route path="reports/route-delivery" element={<RouteDeliveryReportPage />} />
          <Route path="reports/outstanding" element={<OutstandingReportPage />} />
          <Route path="reports/revenue" element={<RevenueReportPage />} />
          <Route path="reports/product-sales" element={<ProductSalesReportPage />} />
          <Route path="reports/missed-deliveries" element={<MissedDeliveriesReportPage />} />
          <Route path="reports/subscription-changes" element={<SubscriptionChangesReportPage />} />
          <Route path="users" element={<UserListPage />} />
          <Route path="users/new" element={<UserFormPage />} />
          <Route path="users/:id/edit" element={<UserFormPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="audit-logs" element={<AuditLogPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/permissions" element={<RequireRole role="super_admin"><PermissionMatrixPage /></RequireRole>} />
          <Route path="collections/overview" element={<AdminCollectionOverviewPage />} />
          <Route path="collections/assignments" element={<Navigate to="/collections/agents-management" replace />} />
          <Route path="collections/remittances" element={<AgentRemittancePage />} />
          <Route path="collections/balances" element={<AgentBalancesPage />} />
          <Route path="collections/dashboard" element={<RequireAgentRole type="pickup"><AgentCollectionDashboardPage /></RequireAgentRole>} />
          <Route path="collections/my-work" element={<Navigate to="/milk-collections" replace />} />
          <Route path="collections/agents-management" element={<AgentsManagementPage />} />
          <Route path="slips/*" element={<Navigate to="/milk-collections" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes></Suspense>
      </ToastProvider>
    </AuthContext.Provider>
  );
}
