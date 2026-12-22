import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { greeting, setDisplayTimeZone } from "@/lib/formatters";
import { useAuthStore } from "@/stores/authStore";
import { TopHeroCard } from "./TopHeroCard";

afterEach(() => { useAuthStore.setState({ user: null }); setDisplayTimeZone("America/Guatemala"); });

it("greets the signed-in user under the title", () => {
  useAuthStore.setState({ user: { id: "v", nombre: "Vera", email: "v@test.dev", rol: "VIEWER" } });
  render(<MemoryRouter><TopHeroCard title="Dashboard" /></MemoryRouter>);
  expect(screen.getByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  expect(screen.getByText(/^(Buenos días|Buenas tardes|Buenas noches), Vera$/)).toBeInTheDocument();
});

it.each([
  ["10:59", "Buenas noches"], ["11:00", "Buenos días"], ["17:59", "Buenos días"],
  ["18:00", "Buenas tardes"], ["00:59", "Buenas tardes"], ["01:00", "Buenas noches"], ["06:00", "Buenas noches"],
])("greets by the platform clock (%s UTC in Guatemala)", (utc, expected) => {
  expect(greeting(new Date(`2026-12-21T${utc}:00Z`))).toBe(expected);
});
