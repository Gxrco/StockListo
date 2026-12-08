import { render, screen, waitFor } from "@testing-library/react";
import { RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";

vi.mock("@/components/layout/AppLayout", async () => {
  const { Outlet } = await import("react-router-dom");
  return { AppLayout: () => <Outlet /> };
});
vi.mock("@/routes/RequireAuth", () => ({ RequireAuth: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/routes/RequireRole", () => ({ RequireRole: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/pages/Solicitudes", () => ({ default: () => <p>Solicitudes unificadas</p> }));

it("redirects the legacy route to the unified workspace with vista=mias", async () => {
  const { router } = await import("@/routes");
  await router.navigate("/mis-solicitudes");
  render(<RouterProvider router={router} />);
  expect(await screen.findByText("Solicitudes unificadas")).toBeInTheDocument();
  await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe("/solicitudes?vista=mias"));
  expect(router.state.historyAction).toBe("REPLACE");
  router.dispose();
});
