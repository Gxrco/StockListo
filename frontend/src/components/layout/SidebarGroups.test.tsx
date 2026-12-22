import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { useAuthStore } from "@/stores/authStore";
import { Sidebar } from "./Sidebar";

afterEach(() => useAuthStore.setState({ user: null }));

it.each([
  ["ADMIN", { Operaciones: ["Ingreso", "Despacho", "Notas de despacho"], Seguimiento: ["Solicitudes", "Alertas"], Consultas: ["Inventario", "Kardex", "Reportes"], Administración: ["Usuarios", "Configuración"] }],
  ["OPERATOR", { Operaciones: ["Ingreso", "Despacho", "Notas de despacho"], Seguimiento: ["Solicitudes"], Consultas: ["Inventario", "Kardex"] }],
  ["VIEWER", { Consultas: ["Inventario", "Kardex"] }],
] as const)("groups the menu by task for %s and hides empty groups", (rol, groups) => {
  useAuthStore.setState({ user: { id: "u", nombre: "Ana", email: "a@test.dev", rol } });
  render(<MemoryRouter><Sidebar /></MemoryRouter>);
  const nav = screen.getByRole("navigation", { name: "Navegación principal" });
  expect(within(nav).getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
  for (const [group, labels] of Object.entries(groups)) {
    const list = within(nav).getByRole("list", { name: group });
    expect(within(list).getAllByRole("link").map(link => link.textContent)).toEqual(labels);
  }
  expect(within(nav).getAllByRole("list")).toHaveLength(Object.keys(groups).length + 1);
});
