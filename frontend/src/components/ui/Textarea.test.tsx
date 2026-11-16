import { createRef, useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { useForm } from "react-hook-form";
import { Textarea } from "./Textarea";

it("associates unique generated labels and preserves explicit ids, rows and native attributes", () => {
  render(<><Textarea label="Notas" /><Textarea label="Detalle" id="detail" rows={5} required placeholder="Escribe aquí" /></>);
  const notes = screen.getByLabelText("Notas");
  const detail = screen.getByLabelText("Detalle");
  expect(notes.id).toBeTruthy();
  expect(notes).toHaveAttribute("rows", "3");
  expect(detail).toHaveAttribute("id", "detail");
  expect(detail).toHaveAttribute("rows", "5");
  expect(detail).toBeRequired();
  expect(detail).toHaveAttribute("placeholder", "Escribe aquí");
  expect(notes.id).not.toBe(detail.id);
  expect(notes).toHaveClass("rounded-btn", "px-3", "py-2", "text-base", "md:text-sm", "pointer-coarse:min-h-11", "border-[hsl(var(--border))]", "focus-visible:ring-[hsl(var(--primary))]");
});

it("shows hints or errors, associates descriptions and styles disabled and error states", () => {
  const ref = createRef<HTMLTextAreaElement>();
  const { rerender } = render(<Textarea ref={ref} label="Notas" hint="Opcional" aria-describedby="external" />);
  const input = screen.getByLabelText("Notas");
  expect(ref.current).toBe(input);
  expect(input).toHaveAccessibleDescription("Opcional");
  expect(input.getAttribute("aria-describedby")).toContain("external");
  rerender(<Textarea ref={ref} label="Notas" hint="Opcional" error="Requerido" disabled className="resize-none" />);
  expect(screen.queryByText("Opcional")).not.toBeInTheDocument();
  expect(input).toHaveAccessibleDescription("Requerido");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toBeDisabled();
  expect(input).toHaveClass("border-[hsl(var(--error))]", "focus-visible:ring-[hsl(var(--error))]", "disabled:cursor-not-allowed", "disabled:bg-gray-100", "disabled:text-gray-400", "resize-none");
});

it("counts uncontrolled edits from the default value and preserves change handlers", async () => {
  const onChange = vi.fn();
  render(<Textarea label="Notas" defaultValue="Hola" maxLength={8} onChange={onChange} />);
  expect(screen.getByText("4/8")).toHaveAttribute("aria-live", "polite");
  await userEvent.type(screen.getByLabelText("Notas"), " mundo");
  expect(screen.getByLabelText("Notas")).toHaveValue("Hola mun");
  expect(screen.getByText("8/8")).toBeInTheDocument();
  expect(onChange).toHaveBeenCalled();
});

it("counts controlled values including external updates and omits the counter without maxLength", () => {
  const { rerender } = render(<Textarea label="Notas" value="Hola" maxLength={500} readOnly />);
  expect(screen.getByText("4/500")).toBeInTheDocument();
  rerender(<Textarea label="Notas" value="" maxLength={500} readOnly />);
  expect(screen.getByText("0/500")).toBeInTheDocument();
  rerender(<Textarea label="Notas" />);
  expect(screen.queryByText(/\/500/)).not.toBeInTheDocument();
});

it("forwards react-hook-form registration for initial values, edits and submission", async () => {
  const submit = vi.fn();
  function Form() {
    const { register, handleSubmit } = useForm({ defaultValues: { notes: "Inicial" } });
    const [saved, setSaved] = useState(false);
    return <form onSubmit={handleSubmit(data => { submit(data); setSaved(true); })}>
      <Textarea label="Notas" {...register("notes")} />
      <button type="submit">Guardar</button>
      {saved && <p>Guardado</p>}
    </form>;
  }
  render(<Form />);
  expect(screen.getByLabelText("Notas")).toHaveValue("Inicial");
  fireEvent.change(screen.getByLabelText("Notas"), { target: { value: "Nueva nota" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ notes: "Nueva nota" }));
});
