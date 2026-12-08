import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { InfoTip } from "./InfoTip";

it("opens on keyboard focus and closes on Escape without reopening", async () => {
  render(<InfoTip aria-label="Acerca de FEFO">Primero vence, primero sale.<a href="#detalle">Detalle</a></InfoTip>);
  const trigger = screen.getByRole("button", { name: "Acerca de FEFO" });
  expect(trigger).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11");
  await userEvent.tab();
  expect(trigger).toHaveFocus();
  expect(await screen.findByRole("dialog", { name: "Acerca de FEFO" })).toHaveTextContent("Primero vence");
  await userEvent.tab();
  expect(screen.getByRole("link", { name: "Detalle" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(trigger).toHaveFocus();
});

it("opens on click and touch and dismisses outside without stealing focus", async () => {
  render(<><InfoTip>Información adicional</InfoTip><button>Otro</button></>);
  const trigger = screen.getByRole("button", { name: "Más información" });
  await userEvent.click(trigger);
  expect(await screen.findByRole("dialog")).toHaveTextContent("Información adicional");
  await userEvent.click(screen.getByRole("button", { name: "Otro" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Otro" })).toHaveFocus();
  const user = userEvent.setup();
  await user.pointer([{ keys: "[TouchA>]", target: trigger }, { keys: "[/TouchA]" }]);
  expect(await screen.findByRole("dialog")).toHaveTextContent("Información adicional");
});
