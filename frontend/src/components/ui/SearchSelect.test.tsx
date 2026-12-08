import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { SearchSelect } from "./SearchSelect";

type Item = { id: number; name: string };
const first = { id: 1, name: "Manzana" };
const second = { id: 2, name: "Naranja" };
const getKey = (item: Item) => item.id;
const getLabel = (item: Item) => item.name;
const base = { getKey, getLabel, value: null, onChange: vi.fn(), label: "Producto" };
afterEach(() => vi.useRealTimers());

it("associates its label, navigates and selects with ARIA 1.2 input focus", async () => {
  const onChange = vi.fn();
  render(<SearchSelect {...base} onChange={onChange} fetchPage={async () => ({ items: [first, second], total: 2 })} renderOption={item => <strong>{item.name}</strong>} />);
  const input = screen.getByRole("combobox", { name: "Producto" });
  expect(input).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(input);
  const options = await screen.findAllByRole("option");
  expect(screen.getByRole("listbox")).toHaveAttribute("id", input.getAttribute("aria-controls"));
  await userEvent.keyboard("{ArrowDown}");
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
  await userEvent.keyboard("{End}{Enter}");
  expect(onChange).toHaveBeenCalledWith(second);
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

it("clears a controlled selection, supports pointer selection and hides clear when disabled", async () => {
  const fetchPage = vi.fn(async () => ({ items: [first], total: 1 }));
  function Picker() {
    const [value, onChange] = useState<Item | null>(first);
    return <SearchSelect {...base} value={value} onChange={onChange} fetchPage={fetchPage} />;
  }
  const { unmount } = render(<Picker />);
  expect(screen.getByRole("combobox")).toHaveValue("Manzana");
  await userEvent.click(screen.getByRole("button", { name: "Limpiar Producto" }));
  expect(screen.getByRole("combobox")).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Limpiar Producto" })).not.toBeInTheDocument();
  await userEvent.click(await screen.findByRole("option", { name: "Manzana" }));
  expect(screen.getByRole("combobox")).toHaveValue("Manzana");
  unmount();
  render(<SearchSelect {...base} value={first} fetchPage={fetchPage} disabled />);
  expect(screen.getByRole("combobox")).toBeDisabled();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("debounces search and discards out-of-order responses", async () => {
  vi.useFakeTimers();
  let resolveOld!: (result: { items: Item[]; total: number }) => void;
  const fetchPage = vi.fn((search: string) => search === "" ? new Promise<{ items: Item[]; total: number }>(resolve => { resolveOld = resolve; }) : Promise.resolve({ items: [second], total: 1 }));
  render(<SearchSelect {...base} fetchPage={fetchPage} />);
  fireEvent.focus(screen.getByRole("combobox"));
  expect(screen.getByRole("status")).toHaveTextContent("Cargando");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "na" } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "naranja" } });
  await act(async () => vi.advanceTimersByTime(299));
  expect(fetchPage).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTime(1));
  expect(fetchPage).toHaveBeenLastCalledWith("naranja", 1);
  await act(async () => resolveOld({ items: [first], total: 1 }));
  expect(screen.queryByRole("option", { name: "Manzana" })).not.toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Naranja" })).toBeInTheDocument();
});

it("accumulates pages with count, preserves results on load-more errors and retries the failed page", async () => {
  const fetchPage = vi.fn().mockResolvedValueOnce({ items: [first], total: 2 }).mockRejectedValueOnce(new Error("private"))
    .mockResolvedValueOnce({ items: [first, second], total: 2 });
  render(<SearchSelect {...base} fetchPage={fetchPage} />);
  await userEvent.click(screen.getByRole("combobox"));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 de 2"));
  await userEvent.click(screen.getByRole("button", { name: "Cargar más" }));
  expect(await screen.findByRole("alert")).not.toHaveTextContent("private");
  expect(screen.getByRole("option", { name: "Manzana" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 de 2"));
  expect(fetchPage).toHaveBeenLastCalledWith("", 2);
  expect(screen.getAllByRole("option")).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
});

it("shows empty and initial error states and closes on Escape or outside blur", async () => {
  const fetchPage = vi.fn().mockRejectedValueOnce(new Error("private")).mockResolvedValue({ items: [], total: 0 });
  render(<><SearchSelect {...base} clearable={false} fetchPage={fetchPage} /><button>Otro</button></>);
  const input = screen.getByRole("combobox");
  await userEvent.click(input);
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar");
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Sin resultados")).toBeVisible();
  await userEvent.click(input);
  await userEvent.keyboard("{Escape}");
  expect(input).toHaveAttribute("aria-expanded", "false");
  await userEvent.keyboard("{ArrowDown}");
  expect(input).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(screen.getByRole("button", { name: "Otro" }));
  expect(input).toHaveAttribute("aria-expanded", "false");
});

it("does not let Enter submit a surrounding form while choosing and Escape does not close a parent dialog", async () => {
  const onSubmit = vi.fn(event => event.preventDefault());
  const parentKey = vi.fn();
  render(<form onSubmit={onSubmit} onKeyDown={parentKey}><SearchSelect {...base} fetchPage={async () => ({ items: [first], total: 1 })} /></form>);
  await userEvent.click(screen.getByRole("combobox"));
  await screen.findByRole("option");
  await userEvent.keyboard("{Enter}");
  expect(onSubmit).not.toHaveBeenCalled();
  parentKey.mockClear();
  await userEvent.keyboard("{Escape}");
  expect(parentKey).not.toHaveBeenCalled();
});

it("selects a touch option after WebKit blurs the input with a null relatedTarget", async () => {
  const onChange = vi.fn();
  render(<SearchSelect {...base} onChange={onChange} fetchPage={async () => ({ items: [first], total: 1 })} />);
  const input = screen.getByRole("combobox");
  await userEvent.click(input);
  const option = await screen.findByRole("option", { name: "Manzana" });
  expect(option).toHaveAttribute("tabindex", "-1");
  fireEvent.pointerDown(option, { pointerType: "touch", pointerId: 1 });
  fireEvent.blur(input, { relatedTarget: null });
  expect(screen.getByRole("option", { name: "Manzana" })).toBeVisible();
  fireEvent.pointerUp(option, { pointerType: "touch", pointerId: 1 });
  fireEvent.click(option);
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange).toHaveBeenCalledWith(first);
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(input).toHaveFocus();
});

it("does not select on a cancelled touch and still closes when tapping outside", async () => {
  const onChange = vi.fn();
  render(<><SearchSelect {...base} onChange={onChange} fetchPage={async () => ({ items: [first], total: 1 })} /><button>Otro</button></>);
  const input = screen.getByRole("combobox");
  await userEvent.click(input);
  const option = await screen.findByRole("option");
  fireEvent.pointerDown(option, { pointerType: "touch" });
  fireEvent.pointerCancel(option, { pointerType: "touch" });
  expect(onChange).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Otro" }));
  expect(input).toHaveAttribute("aria-expanded", "false");
});

it("renders actionable empty content and requires a selected option rather than search text", async () => {
  const create = vi.fn(), submit = vi.fn(event => event.preventDefault());
  function Picker() {
    const [value, onChange] = useState<Item | null>(null);
    return <form onSubmit={submit}><SearchSelect {...base} required value={value} onChange={onChange} debounceMs={0}
      fetchPage={fetchPage} emptyContent={<button type="button" onClick={create}>Crear nuevo producto</button>} /><button>Guardar</button></form>;
  }
  const fetchPage = vi.fn(async (search: string) => ({ items: search ? [] : [first], total: search ? 0 : 1 }));
  const { container } = render(<Picker />);
  const input = screen.getByRole("combobox", { name: "Producto" });
  expect(input).toHaveAttribute("aria-required", "true");
  expect(container.querySelector("label span")).toHaveAttribute("aria-hidden", "true");
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(submit).not.toHaveBeenCalled();
  await userEvent.type(input, "ausente");
  await userEvent.click(await screen.findByRole("button", { name: "Crear nuevo producto" }));
  expect(create).toHaveBeenCalledOnce();
  expect(screen.queryByText("Sin resultados")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(submit).not.toHaveBeenCalled();
  await userEvent.click(input);
  await userEvent.click(await screen.findByRole("option", { name: "Manzana" }));
  expect(input).toBeValid();
  await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(submit).toHaveBeenCalledOnce();
});
