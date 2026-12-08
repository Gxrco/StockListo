import { useEffect } from "react";
import { api, ApiError } from "@/lib/api";
import { queryClient } from "@/lib/queryClient";
import { setDisplayTimeZone } from "@/lib/formatters";
import { useAuthStore, type User } from "@/stores/authStore";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";

export function AppLayout() {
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
          current.user?.zonaHoraria !== user.zonaHoraria) {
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
          <Outlet />
        </div>
      </main>
    </div>
  );
}
