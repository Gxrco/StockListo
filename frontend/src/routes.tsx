import { Suspense } from "react";
import { createBrowserRouter, Navigate, type RouteObject } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import { RequireAuth } from "@/routes/RequireAuth";
import { RequireRole } from "@/routes/RequireRole";

import { Login, Dashboard, Inventario, Ingreso, Despachos, DespachoDetalle, Despacho, Kardex, KardexImprimir, Solicitudes, Alertas, Reportes, Usuarios, Configuracion } from "@/lib/lazyPage";
export { preloadRoute } from "@/lib/lazyPage";

export const routes: RouteObject[] = [
  { path: "/login", element: <Suspense fallback={<div role="status" aria-label="Cargando página" className="min-h-screen bg-[hsl(var(--background))]" />}><Login /></Suspense> },
  {
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Dashboard /> },
      { path: "inventario", element: <Inventario /> },
      {
        path: "ingreso",
        element: (
          <RequireRole roles={["ADMIN", "OPERATOR"]}>
            <Ingreso />
          </RequireRole>
        ),
      },
      {
        path: "despacho",
        element: (
          <RequireRole roles={["ADMIN", "OPERATOR"]}>
            <Despacho />
          </RequireRole>
        ),
      },
      { path: "despachos", element: <RequireRole roles={["ADMIN", "OPERATOR"]}><Despachos /></RequireRole> },
      { path: "despachos/:id", element: <RequireRole roles={["ADMIN", "OPERATOR"]}><DespachoDetalle /></RequireRole> },
      { path: "kardex/:productId?", element: <Kardex /> },
      { path: "kardex/:productoId/imprimir", element: <KardexImprimir /> },
      { path: "solicitudes", element: <RequireRole roles={["ADMIN", "OPERATOR"]}><Solicitudes /></RequireRole> },
      {
        path: "mis-solicitudes",
        element: <RequireRole roles={["ADMIN", "OPERATOR"]}><Navigate to="/solicitudes?vista=mias" replace /></RequireRole>,
      },
      {
        path: "alertas",
        element: (
          <RequireRole roles={["ADMIN"]}>
            <Alertas />
          </RequireRole>
        ),
      },
      {
        path: "reportes",
        element: (
          <RequireRole roles={["ADMIN"]}>
            <Reportes />
          </RequireRole>
        ),
      },
      {
        path: "usuarios",
        element: (
          <RequireRole roles={["ADMIN"]}>
            <Usuarios />
          </RequireRole>
        ),
      },
      {
        path: "configuracion",
        element: (
          <RequireRole roles={["ADMIN"]}>
            <Configuracion />
          </RequireRole>
        ),
      },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
