import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DIALOG_EXIT_MS, useDialogPresence } from "./useDialogPresence";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("keeps the item while the dialog closes, then releases it", () => {
  const { result, rerender } = renderHook(({ value }) => useDialogPresence(value), { initialProps: { value: "a" as string | null } });
  expect(result.current).toMatchObject({ item: "a", open: true });
  rerender({ value: null });
  expect(result.current).toMatchObject({ item: "a", open: false });
  act(() => { vi.advanceTimersByTime(DIALOG_EXIT_MS); });
  expect(result.current).toMatchObject({ item: null, open: false });
});

it("gives a reopened dialog a new key, even during the exit, and does not drop it later", () => {
  const { result, rerender } = renderHook(({ value }) => useDialogPresence(value), { initialProps: { value: "a" as string | null } });
  const first = result.current.key;
  rerender({ value: null });
  rerender({ value: "a" });
  expect(result.current.open).toBe(true);
  expect(result.current.key).not.toBe(first);
  act(() => { vi.advanceTimersByTime(DIALOG_EXIT_MS * 2); });
  expect(result.current).toMatchObject({ item: "a", open: true });
});

it("keeps the key when the same record is edited in place", () => {
  const { result, rerender } = renderHook(({ value }) => useDialogPresence(value, item => item.id), { initialProps: { value: { id: 1, name: "a" } } });
  const first = result.current.key;
  rerender({ value: { id: 1, name: "b" } });
  expect(result.current).toMatchObject({ key: first, item: { name: "b" } });
  rerender({ value: { id: 2, name: "c" } });
  expect(result.current.key).not.toBe(first);
});
