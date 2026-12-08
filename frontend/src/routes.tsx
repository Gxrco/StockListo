import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/Skeleton";
import { createBrowserRouter, Navigate, type RouteObject } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import { RequireAuth } from "@/routes/RequireAuth";
import { RequireRole } from "@/routes/RequireRole";

const Login = lazy(() => import("@/pages/Login"));
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Inventario = lazy(() => import("@/pages/Inventario"));
const Ingreso = lazy(() => import("@/pages/Ingreso"));
const Despachos = lazy(() => import("@/pages/Despachos"));
const DespachoDetalle = lazy(() => import("@/pages/DespachoDetalle"));
const Despacho = lazy(() => import("@/pages/Despacho"));
const Kardex = lazy(() => import("@/pages/Kardex"));
const KardexImprimir = lazy(() => import("@/pages/KardexImprimir"));
const Solicitudes = lazy(() => import("@/pages/Solicitudes"));
const Alertas = lazy(() => import("@/pages/Alertas"));
const Reportes = lazy(() => import("@/pages/Reportes"));
const Usuarios = lazy(() => import("@/pages/Usuarios"));
const Configuracion = lazy(() => import("@/pages/Configuracion"));

export const routes: RouteObject[] = [
  { path: "/login", element: <Suspense fallback={<Skeleton className="h-96 w-full" />}><Login /></Suspense> },
  {
    element: (
      <RequireAuth>
        <Suspense fallback={<div role="status" aria-label="Cargando página" className="p-5"><Skeleton className="h-96 w-full" /></div>}><AppLayout /></Suspense>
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
