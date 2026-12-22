import { compareDecimal } from "@/lib/formatters";
import type { User } from "@/stores/authStore";

/** Mirrors `needs_authorization` in backend/app/core/policy.py. Only informs the user; the server decides. */
export function needsAuthorization(user: User | null, operation: "INGRESO" | "DESPACHO", units = 0, amount = "0"): boolean | undefined {
  const policy = user?.autorizaciones;
  if (!user || !policy) return undefined;
  const admin = user.rol === "ADMIN";
  if (operation === "INGRESO") return !admin && policy.ingresoOperador;
  return (!admin && policy.despacho) || units >= policy.umbralUnidades || compareDecimal(amount, policy.umbralMonto) >= 0;
}
