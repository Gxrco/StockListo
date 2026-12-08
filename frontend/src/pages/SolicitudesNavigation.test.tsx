import { render, screen } from "@testing-library/react";
import { MemoryRouter, useRoutes } from "react-router-dom";
import { expect, it, vi } from "vitest";

vi.mock("@/components/layout/AppLayout", async () => {
  const { Outlet } = await import("react-router-dom");
  return { AppLayout: () => <Outlet /> };
});
vi.mock("@/routes/RequireAuth", () => ({ RequireAuth: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/routes/RequireRole", () => ({ RequireRole: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/pages/Solicitudes", async () => {
  const { useLocation } = await import("react-router-dom");
  function Solicitudes() { const location = useLocation(); return <p>Solicitudes unificadas {location.pathname + location.search}</p>; }
  return { default: Solicitudes };
});

// A data router builds a fetch Request per navigation, which jsdom's AbortSignal rejects;
// rendering the same route objects with useRoutes exercises the redirect without it.
it("redirects the legacy route to the unified workspace with vista=mias", async () => {
  const { routes } = await import("@/routes");
  function App() { return useRoutes(routes); }
  render(<MemoryRouter initialEntries={["/mis-solicitudes"]}><App /></MemoryRouter>);
  expect(await screen.findByText("Solicitudes unificadas /solicitudes?vista=mias")).toBeInTheDocument();
});
