import { useCartStore } from "./cartStore";
import { useAlertStore } from "./alertStore";
import { queryClient } from "@/lib/queryClient";
import { setDisplayTimeZone } from "@/lib/formatters";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface AuthorizationPolicy {
  ingresoOperador: boolean;
  despacho: boolean;
  umbralUnidades: number;
  umbralMonto: string;
}

export interface User {
  id: string;
  nombre: string;
  email: string;
  rol: string;
  activo?: boolean;
  zonaHoraria?: string;
  autorizaciones?: AuthorizationPolicy;
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

interface AuthState {
  user: User | null;
  tokens: Tokens | null;
  login: (user: User, tokens: Tokens) => void;
  setTokens: (tokens: Tokens) => void;
  setUser: (user: User) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      tokens: null,
      login: (user, tokens) => {
        setDisplayTimeZone(user.zonaHoraria ?? "America/Guatemala");
        set({ user, tokens });
      },
      setTokens: (tokens) => set({ tokens }),
      setUser: (user) => {
        setDisplayTimeZone(user.zonaHoraria ?? "America/Guatemala");
        set({ user });
      },
      logout: () => {
        const refreshToken = useAuthStore.getState().tokens?.refreshToken;
        if (refreshToken) {
          void fetch("/api/v1/auth/logout", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken }),
          }).catch(() => undefined);
        }
        setDisplayTimeZone("America/Guatemala");
        set({ user: null, tokens: null });
        useCartStore.getState().clearCart();
        useAlertStore.getState().setUnreadCount(0);
        queryClient.clear();
      },
    }),
    { name: "stocklisto-auth", onRehydrateStorage: () => state => {
      setDisplayTimeZone(state?.user?.zonaHoraria ?? "America/Guatemala");
    } },
  ),
);
