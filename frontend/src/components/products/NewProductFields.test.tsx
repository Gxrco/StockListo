import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { NewProductFields, useNewProduct } from "./NewProductFields";

vi.mock("@/lib/api", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/api")>(), api: { get: vi.fn(), post: vi.fn() } }));

let nextInm: string | null;
const created = vi.fn(), failed = vi.fn();

function Harness() {
  const { form, submit } = useNewProduct(created, failed);
  const [guided, setGuided] = useState(false);
  return <form noValidate onSubmit={submit}><NewProductFields form={form} guided={guided} /><button type="button" onClick={() => setGuided(!guided)}>Ayuda</button><button>Guardar</button></form>;
}
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness /></QueryClientProvider>);
const code = () => screen.getByLabelText("Código");
const choose = async (id: string) => {
  await screen.findByRole("option", { name: "Inmunología" });
  fireEvent.change(screen.getByLabelText("Categoría"), { target: { value: id } });
};

beforeEach(() => {
  vi.clearAllMocks();
  nextInm = "INM0068";
  vi.mocked(api.get).mockImplementation(async path => {
    if (path === "/categories") return { data: [{ id: "inm", nombre: "Inmunología" }, { id: "bact", nombre: "Bacteriología" }, { id: "sin", nombre: "Sin prefijo" }] };
    if (path.includes("next-code")) {
      if (path.endsWith("=inm")) return { data: { prefijo: "INM", siguiente: nextInm, ultimos: [{ codigo: "INM0067", nombre: "Reactivo A" }, { codigo: "INM0066", nombre: "Reactivo B" }] } };
      if (path.endsWith("=bact")) return { data: { prefijo: "BACT", siguiente: "BACT061", ultimos: [] } };
      return { data: { prefijo: null, siguiente: null, ultimos: [] } };
    }
    if (path.includes("check-code")) return { data: { producto: /inm0067$/i.test(path) ? { id: "a", codigo: "INM0067", nombre: "Reactivo A", activo: true } : null } };
    if (path.includes("similar")) return { data: path.includes("Guantes") ? [{ id: "g", codigo: "CONSUM10", nombre: "GUANTES M", activo: false }] : [] };
    throw new Error(path);
  });
});

it("proposes the code that follows and changes it with the category", async () => {
  show();
  await choose("inm");
  await waitFor(() => expect(code()).toHaveValue("INM0068"));
  expect(screen.queryByText(/Último/)).not.toBeInTheDocument();
  expect(await screen.findByText("Disponible")).toBeInTheDocument();
  await choose("bact");
  await waitFor(() => expect(code()).toHaveValue("BACT061"));
  expect(screen.getByText("Será el primer código de esta categoría.")).toBeInTheDocument();
  await choose("sin");
  await waitFor(() => expect(code()).toHaveValue(""));
  expect(screen.getByText(/no tiene prefijo/)).toBeInTheDocument();
});

it("keeps a typed code, says who uses it and offers the suggestion again", async () => {
  show();
  await choose("inm");
  await waitFor(() => expect(code()).toHaveValue("INM0068"));
  await userEvent.clear(code());
  await userEvent.type(code(), "inm0067");
  expect(await screen.findByText("Ya lo usa Reactivo A (INM0067).")).toBeInTheDocument();
  expect(screen.queryByText("Disponible")).not.toBeInTheDocument();
  await choose("bact");
  const use = await screen.findByRole("button", { name: "Usar BACT061" });
  expect(code()).toHaveValue("inm0067");
  await userEvent.click(use);
  expect(code()).toHaveValue("BACT061");
});

it("warns about similar names", async () => {
  show();
  await userEvent.type(screen.getByLabelText("Nombre del producto"), "Guantes");
  expect(await screen.findByText("CONSUM10 · GUANTES M (inactivo)")).toBeInTheDocument();
});

it("shows only the last code with help, without losing what was typed", async () => {
  show();
  await choose("inm");
  await userEvent.type(screen.getByLabelText("Nombre del producto"), "Kit");
  expect(screen.queryByText(/Último/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Ayuda" }));
  expect(screen.getByText("Último: INM0067 · Reactivo A")).toBeInTheDocument();
  expect(screen.queryByText(/INM0066/)).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "¿De qué categoría es?" })).toBeInTheDocument();
  expect(screen.getByLabelText("Nombre del producto")).toHaveValue("Kit");
  expect(code()).toHaveValue("INM0068");
});

it("proposes the following code when someone took it first, keeping the rest", async () => {
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError({ type: "conflict", title: "Conflicto", status: 409, detail: "Ya existe un producto con código 'INM0068'." }))
    .mockResolvedValueOnce({ data: { id: "new", codigo: "INM0069", nombre: "Kit" } });
  show();
  await choose("inm");
  await waitFor(() => expect(code()).toHaveValue("INM0068"));
  await userEvent.type(screen.getByLabelText("Nombre del producto"), "Kit");
  nextInm = "INM0069";
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(code()).toHaveValue("INM0069"));
  expect(failed).toHaveBeenCalledWith("Ya existe un producto con código 'INM0068'. Revisa el código y vuelve a guardar.");
  expect(screen.getByLabelText("Nombre del producto")).toHaveValue("Kit");
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(created).toHaveBeenCalledWith({ id: "new", codigo: "INM0069", nombre: "Kit", unidadBase: "unidad" }));
});

it("leaves the code to the user when suggestions are off, still checking it", async () => {
  nextInm = null;
  show();
  await choose("inm");
  expect(await screen.findByText("Los códigos de esta categoría empiezan con INM.")).toBeInTheDocument();
  expect(code()).toHaveValue("");
  await userEvent.type(code(), "INM0067");
  expect(await screen.findByText("Ya lo usa Reactivo A (INM0067).")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Usar/ })).not.toBeInTheDocument();
});
