import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { formatDate, formatDateTime } from "@/lib/formatters";
import { DateCell } from "./DateCell";

const normalize = (text: string) => text.replace(/\s/g, " ");
const iso = "2026-12-08T16:35:00Z";

it("renders a semantic date with full date-time on hover and keyboard focus", async () => {
  render(<><DateCell iso={iso} /><button>Otro</button></>);
  const time = screen.getByText(formatDate(iso));
  expect(time.tagName).toBe("TIME");
  expect(time).toHaveAttribute("datetime", iso);
  expect(time).toHaveAttribute("title", formatDateTime(iso));
  await userEvent.hover(time);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(normalize(formatDateTime(iso)));
  await userEvent.hover(screen.getByRole("tooltip"));
  expect(screen.getByRole("tooltip")).toBeVisible();
  await userEvent.unhover(screen.getByRole("tooltip"));
  await userEvent.unhover(time);
  await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
  await userEvent.tab();
  expect(time).toHaveFocus();
  expect(await screen.findByRole("tooltip")).toHaveTextContent(normalize(formatDateTime(iso)));
  expect(time).toHaveAccessibleDescription(formatDateTime(iso));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
  expect(time).toHaveFocus();
  await userEvent.tab();
  expect(screen.getByRole("button")).toHaveFocus();
});

it("renders full date-time inline for phone cards", () => {
  render(<DateCell iso={iso} full />);
  const time = screen.getByText(normalize(formatDateTime(iso)));
  expect(time).toHaveAttribute("datetime", iso);
  expect(time).not.toHaveAttribute("tabindex");
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
});
