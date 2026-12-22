import { Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { api, ApiError } from "@/lib/api";
import { queryClient } from "@/lib/queryClient";
import { setDisplayTimeZone } from "@/lib/formatters";
import { useAuthStore, type User } from "@/stores/authStore";
import { Outlet, useLocation, useNavigationType } from "react-router-dom";
import { Sidebar } from "./Sidebar";

import { gsap, motionAllowed, useGSAP } from "@/lib/motion";
import { preloadPagesForRole } from "@/lib/lazyPage";
import { Skeleton } from "@/components/ui/Skeleton";

function PageEnter({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    if (!motionAllowed()) return;
    gsap.fromTo(ref.current, { autoAlpha: 0, y: 8 }, { autoAlpha: 1, y: 0, duration: 0.25, ease: "power2.out", clearProps: "all" });
  }, { scope: ref, dependencies: [pathname], revertOnUpdate: true });
  return <div ref={ref}>{children}</div>;
}

export function AppLayout() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const previousPathname = useRef(pathname);
  const role = useAuthStore(state => state.user?.rol);
  useLayoutEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    if (navigationType !== "POP") window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  useEffect(() => {
    if (!role || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const preload = () => preloadPagesForRole(role);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preload);
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(preload, 1000);
    return () => window.clearTimeout(id);
  }, [role]);
  useEffect(() => {
    let disposed = false;
    let pending = false;
    async function syncUser() {
      const session = useAuthStore.getState();
      if (pending || !session.user || !session.tokens) return;
      setDisplayTimeZone(session.user.zonaHoraria ?? "America/Guatemala");
      pending = true;
      try {
        const user = await api.get<User>("/auth/me");
        const current = useAuthStore.getState();
        if (disposed || current.user !== session.user) return;
        setDisplayTimeZone(user.zonaHoraria ?? "America/Guatemala");
        if (current.user?.zonaHoraria !== user.zonaHoraria) void queryClient.invalidateQueries();
        if (user.activo === false) current.logout();
        else if (current.user?.rol !== user.rol || current.user?.activo !== true ||
          current.user?.nombre !== user.nombre || current.user?.email !== user.email ||
          current.user?.zonaHoraria !== user.zonaHoraria ||
          JSON.stringify(current.user?.autorizaciones) !== JSON.stringify(user.autorizaciones)) {
          current.setUser({ ...user, activo: true });
        }
      } catch (error) {
        const current = useAuthStore.getState();
        if (!disposed && current.user === session.user && error instanceof ApiError && error.problem.status === 401) {
          current.logout();
        }
      } finally {
        pending = false;
      }
    }
    void syncUser();
    const timer = window.setInterval(() => void syncUser(), 5 * 60 * 1000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);

  return (
    <div className="flex flex-col lg:flex-row min-h-screen bg-white">
      <Sidebar />
      <main className="min-w-0 flex-1 bg-white">
        <div className="mx-auto max-w-[1280px] p-5 lg:p-6">
          <Suspense fallback={<div role="status" aria-label="Cargando página"><Skeleton className="h-96 w-full" /></div>}><PageEnter><Outlet /></PageEnter></Suspense>
        </div>
      </main>
    </div>
  );
}
