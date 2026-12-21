import { matchPath } from "react-router-dom";
import { lazy, useState, type ComponentType } from "react";

type PageModule = { default: ComponentType };

export function lazyPage(loader: () => Promise<PageModule>) {
  let loaded: ComponentType | undefined;
  let pending: Promise<PageModule> | undefined;
  const load = () => pending ??= loader().then(module => {
    loaded = module.default;
    return module;
  }).catch(error => { pending = undefined; throw error; });
  function Page() {
    const [Implementation] = useState(() => loaded ?? lazy(load));
    return <Implementation />;
  }
  Page.preload = () => load().then(() => {}, () => {});
  return Page;
}

export const Login = lazyPage(() => import("@/pages/Login"));
export const Dashboard = lazyPage(() => import("@/pages/Dashboard"));
export const Inventario = lazyPage(() => import("@/pages/Inventario"));
export const Ingreso = lazyPage(() => import("@/pages/Ingreso"));
export const Despachos = lazyPage(() => import("@/pages/Despachos"));
export const DespachoDetalle = lazyPage(() => import("@/pages/DespachoDetalle"));
export const Despacho = lazyPage(() => import("@/pages/Despacho"));
export const Kardex = lazyPage(() => import("@/pages/Kardex"));
export const KardexImprimir = lazyPage(() => import("@/pages/KardexImprimir"));
export const Solicitudes = lazyPage(() => import("@/pages/Solicitudes"));
export const Alertas = lazyPage(() => import("@/pages/Alertas"));
export const Reportes = lazyPage(() => import("@/pages/Reportes"));
export const Usuarios = lazyPage(() => import("@/pages/Usuarios"));
export const Configuracion = lazyPage(() => import("@/pages/Configuracion"));

const pageRoutes = [
  { path: "/", page: Dashboard },
  { path: "/inventario", page: Inventario },
  { path: "/ingreso", page: Ingreso, roles: ["ADMIN", "OPERATOR"] },
  { path: "/despacho", page: Despacho, roles: ["ADMIN", "OPERATOR"] },
  { path: "/despachos", page: Despachos, roles: ["ADMIN", "OPERATOR"] },
  { path: "/despachos/:id", page: DespachoDetalle, roles: ["ADMIN", "OPERATOR"] },
  { path: "/kardex/:id?", page: Kardex },
  { path: "/kardex/:id/imprimir", page: KardexImprimir },
  { path: "/solicitudes", page: Solicitudes, roles: ["ADMIN", "OPERATOR"] },
  { path: "/alertas", page: Alertas, roles: ["ADMIN"] },
  { path: "/reportes", page: Reportes, roles: ["ADMIN"] },
  { path: "/usuarios", page: Usuarios, roles: ["ADMIN"] },
  { path: "/configuracion", page: Configuracion, roles: ["ADMIN"] },
];

export function preloadRoute(pathname: string): Promise<void> {
  const path = pathname.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  if (path === "/login") return Login.preload();
  if (path === "/mis-solicitudes") return Solicitudes.preload();
  const route = pageRoutes.find(route => matchPath(route.path, path));
  return route?.page.preload() ?? Promise.resolve();
}

export function preloadPagesForRole(role: string): void {
  for (const route of pageRoutes) {
    if (!route.roles || route.roles.includes(role)) void route.page.preload();
  }
}
