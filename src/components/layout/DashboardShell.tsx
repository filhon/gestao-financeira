"use client";

import { Suspense, useSyncExternalStore } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Sidebar } from "@/components/layout/Sidebar";
import { Header } from "@/components/layout/Header";
import { MobileNav } from "@/components/layout/MobileNav";
import { GlobalSearch } from "@/components/layout/GlobalSearch";
import { GlobalTransactionDetailModal } from "@/components/features/finance/GlobalTransactionDetailModal";
import { FeedbackPanel } from "@/components/features/feedback/FeedbackPanel";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { BatchRunTray } from "@/components/layout/BatchRunTray";
import { QueryActivityBar } from "@/components/layout/QueryActivityBar";
import { ErrorBoundary } from "@/components/providers/ErrorBoundary";
import { useAuth } from "@/components/providers/AuthProvider";
import { usePermissions } from "@/hooks/usePermissions";
import { Descarte } from "@/components/ui/descarte";
import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";

// Use useSyncExternalStore to detect client-side hydration
// This avoids the "setState in useEffect" warning
const emptySubscribe = () => () => {};
const getSnapshot = () => true;
const getServerSnapshot = () => false;

export default function DashboardShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    getSnapshot,
    getServerSnapshot,
  );
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { canViewDashboard } = usePermissions();

  // Track if the user was ever loaded, to distinguish between
  // "never authenticated" vs "transient null after token refresh"
  const wasAuthenticatedRef = useRef(false);
  useEffect(() => {
    if (user) {
      wasAuthenticatedRef.current = true;
    }
  }, [user]);

  // Security: Block pending/rejected users from accessing dashboard
  // Backward compatibility: if status is missing but active is true, treat as 'active'
  const effectiveStatus = user?.status || (user?.active ? "active" : "pending");

  useEffect(() => {
    if (!loading) {
      if (!user && !wasAuthenticatedRef.current) {
        // Only redirect to login if the user was never authenticated in
        // this session. This prevents a redirect when user is temporarily
        // null during a background token refresh.
        router.push("/login");
      } else if (user) {
        if (effectiveStatus !== "active") {
          router.push("/pending-approval");
        } else if (pathname === "/dashboard" && !canViewDashboard) {
          // If user lands on dashboard root but can't view dashboard (e.g. role 'user'),
          // redirect to their allowed area (e.g. Payables)
          router.push("/financeiro/contas-pagar");
        }
      }
    }
  }, [loading, user, effectiveStatus, canViewDashboard, pathname, router]);

  // Show loading spinner while AuthProvider is initializing
  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!loading && user && effectiveStatus !== "active") {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Avoid hydration mismatch with Radix UI components that generate dynamic IDs
  if (!mounted) {
    return (
      <div className="flex h-screen bg-canvas">
        <div className="hidden md:block w-72 shrink-0 border-r bg-sidebar" />
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="h-14" />
          <main className="relative flex-1 overflow-y-auto p-4 md:px-6 md:py-5">
            {children}
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-canvas">
      <QueryActivityBar />
      <BatchRunTray />
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header />
        <main className="flex flex-1 flex-col overflow-hidden ao-lado:mr-128">
          {/* `relative`: sem ancestral posicionado, um `absolute` aqui dentro
              (ex.: `sr-only`) escapa da rolagem e estica a página inteira.
              Tela que marca `data-larga` ocupa a altura da janela, e só a
              tabela rola (`painel:`; em janela baixa, a página rola inteira). */}
          <div className="relative flex-1 overflow-y-auto p-4 md:px-6 md:pt-5 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] md:pb-5 min-h-0 painel:has-data-[larga=true]:flex painel:has-data-[larga=true]:flex-col">
            <Breadcrumbs />
            <ErrorBoundary>{children}</ErrorBoundary>
          </div>
        </main>
      </div>
      <MobileNav />
      <GlobalSearch />
      <FeedbackPanel />
      {/* useSearchParams exige Suspense no pré-render. */}
      <Suspense fallback={null}>
        <GlobalTransactionDetailModal />
        <Descarte />
      </Suspense>
    </div>
  );
}
