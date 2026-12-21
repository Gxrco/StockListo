import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { ProductDispatchDialog } from "./ProductDispatchDialog";

vi.mock("@/lib/api", () => ({ api: { get: vi.fn(async () => ({data:[]})) }, ApiError: class extends Error {} }));
vi.mock("@/components/ui/Modal", () => ({
  Modal: ({open, children}: {open:boolean; children:React.ReactNode}) => <section data-testid="surface" data-open={open}>{children}</section>,
  ModalHeader: ({children}: {children:React.ReactNode}) => <header>{children}</header>,
  ModalBody: ({children}: {children:React.ReactNode}) => <div>{children}</div>,
  ModalFooter: ({children}: {children:React.ReactNode}) => <footer>{children}</footer>,
  ModalTitle: ({children}: {children:React.ReactNode}) => <h2>{children}</h2>,
  ModalDescription: ({children}: {children:React.ReactNode}) => <p>{children}</p>,
}));
it("retains the selected product and quantity through closing and resets on reopening", () => {
  const product = {id:"p", nombre:"Arroz", codigo:"A", stockActual:10, unidadBase:"unidad", costoPromedioPonderado:"1.25"};
  const wrapper = ({children}: {children:React.ReactNode}) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
  const view = render(<ProductDispatchDialog product={product} cartId="cart" onClose={vi.fn()} />, {wrapper});
  fireEvent.change(screen.getByLabelText("Cantidad"), {target:{value:"3"}});
  view.rerender(<ProductDispatchDialog product={null} cartId="cart" onClose={vi.fn()} />);
  expect(screen.getByTestId("surface")).toHaveAttribute("data-open", "false");
  expect(screen.getByRole("heading", {name:"Arroz"})).toBeInTheDocument();
  expect(screen.getByLabelText("Cantidad")).toHaveValue("3");
  view.rerender(<ProductDispatchDialog product={product} cartId="cart" onClose={vi.fn()} />);
  expect(screen.getByTestId("surface")).toHaveAttribute("data-open", "true");
  expect(screen.getByLabelText("Cantidad")).toHaveValue("1");
});
