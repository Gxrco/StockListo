import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import Login from "./Login";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";

afterEach(() => { cleanup(); vi.restoreAllMocks(); useAuthStore.setState({ user: null, tokens: null }); });
function Destination() { const location = useLocation(); return <p>{location.pathname + location.search + location.hash}</p>; }
function mount() {
  render(<MemoryRouter initialEntries={[{ pathname: "/login", state: { from: { pathname: "/solicitudes", search: "?id=42&vista=mias", hash: "#detalle" } } }]}><Routes><Route path="/login" element={<Login />} /><Route path="/solicitudes" element={<Destination />} /></Routes></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "a@example.com" } });
  fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "password" } });
  fireEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
}
it("returns to the complete original URL after login", async () => {
  vi.spyOn(api, "post").mockResolvedValue({ user: { id: "u", nombre: "Ana", email: "a@example.com", rol: "ADMIN" }, accessToken: "access", refreshToken: "refresh" });
  mount();
  expect(await screen.findByText("/solicitudes?id=42&vista=mias#detalle")).toBeInTheDocument();
});
it("announces a connection failure", async () => {
  vi.spyOn(api, "post").mockRejectedValue(new Error("offline"));
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent("Error de conexión.");
});
