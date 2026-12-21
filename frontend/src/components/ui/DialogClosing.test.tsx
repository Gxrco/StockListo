import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Modal, ModalTitle, ModalDescription } from "./Modal";
import { SidePanel } from "./SidePanel";
import { ConfirmDialog } from "./ConfirmDialog";

const nativeStyle = window.getComputedStyle.bind(window);
afterEach(() => vi.restoreAllMocks());

it.each(["Modal", "SidePanel", "ConfirmDialog"])("%s is inert through its exit and restores focus afterward", async kind => {
  vi.spyOn(window, "getComputedStyle").mockImplementation(element => {
    const style = nativeStyle(element);
    if (element.getAttribute("role") === "dialog") {
      return new Proxy(style, { get(target, key) { return key === "animationName" ? element.getAttribute("data-state") === "closed" ? "exit" : "enter" : Reflect.get(target, key); } });
    }
    return style;
  });
  function Example() {
    const [open, setOpen] = useState(false);
    const props = { open, onClose: () => setOpen(false) };
    return <><button onClick={() => setOpen(true)}>Abrir</button>
      {kind === "Modal" ? <Modal {...props}><ModalTitle>Editar</ModalTitle><ModalDescription>Descripción</ModalDescription><button onClick={() => setOpen(false)}>Terminar</button></Modal>
        : kind === "SidePanel" ? <SidePanel {...props} title="Editar" description="Descripción"><button onClick={() => setOpen(false)}>Terminar</button></SidePanel>
          : <ConfirmDialog {...props} title="Editar" description="Descripción" confirmLabel="Terminar" onConfirm={() => setOpen(false)} />}
    </>;
  }
  render(<Example />);
  const trigger = screen.getByRole("button", { name: "Abrir" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog");
  expect(dialog).not.toHaveAttribute("inert");
  fireEvent.click(screen.getByRole("button", { name: "Terminar" }));
  expect(dialog).toBeInTheDocument();
  expect(dialog).toHaveAttribute("inert", "");
  expect(dialog).toHaveAttribute("data-state", "closed");
  const end = new Event("animationend", { bubbles: true });
  Object.defineProperty(end, "animationName", { value: "exit" });
  fireEvent(dialog, end);
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(trigger).toHaveFocus();
});
