import { useCartStore } from "./cartStore";
import { useAlertStore } from "./alertStore";
import { queryClient } from "@/lib/queryClient";
import { create } from "zustand";
import { persist } from "zustand/middleware";

interface User {
  id: string;
  nombre: string;
  email: string;
  rol: string;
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
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      tokens: null,
      login: (user, tokens) => set({ user, tokens }),
      setTokens: (tokens) => set({ tokens }),
      logout: () => {
        const refreshToken = useAuthStore.getState().tokens?.refreshToken;
        if (refreshToken) {
          void fetch("/api/v1/auth/logout", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken }),
          }).catch(() => undefined);
        }
        set({ user: null, tokens: null });
        useCartStore.getState().clearCart();
        useAlertStore.getState().setUnreadCount(0);
        queryClient.clear();
      },
    }),
    { name: "stocklisto-auth" },
  ),
);
