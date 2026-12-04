import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { request } from "../../lib/http";
import { financeApi } from "./api";
import { ImportDock } from "./import-dock";
import type { FinanceBoard } from "./types";

vi.mock("../../lib/http", () => ({ request: vi.fn() }));

const board: FinanceBoard = {
  settings: {
    currency: "EUR",
    gauge_maximum: 150000,
    savings_mode: "fixed",
    savings_value: 0,
    payment_reminder_days: null,
    reminder_minute: 540,
    categories: [],
    paydays: [],
    default_account_id: "account",
    revision: 1,
  },
  accounts: [],
  month: "2026-12-01",
  today: "2026-12-04",
  income: 0,
  spent: 0,
  profit: 0,
  balance: 0,
  reserved: 0,
  available: 0,
  savings_goal: 0,
  entries: [],
  total_entries: 0,
  items: [],
};

it("imports ten photos and resumes a partial batch with the same request ID", async () => {
  const uploaded = vi
    .spyOn(financeApi, "photo")
    .mockImplementation(async (file) => ({ id: file.name }));
  const send = vi.mocked(request);
  const result = (id: string) => ({ id, entries: [], pending: [] });
  send
    .mockResolvedValueOnce(result("first"))
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockImplementation(async (_path, _method, body) =>
      result((body as { photo_id: string }).photo_id),
    );

  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <ImportDock board={board} onEdit={vi.fn()} />
    </QueryClientProvider>,
  );
  const picker =
    container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const files = Array.from(
    { length: 11 },
    (_, index) =>
      new File(["photo"], `${index + 1}.png`, { type: "image/png" }),
  );

  fireEvent.change(picker, { target: { files } });
  expect(screen.getByText("Choose up to 10 images at once.")).toBeVisible();
  expect(uploaded).not.toHaveBeenCalled();

  fireEvent.change(picker, { target: { files: files.slice(0, 10) } });
  expect(screen.getByText("10 images selected")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Import spending" }));
  await screen.findByText("2.png: Connection lost");
  await screen.findByText("9 images selected");
  expect(uploaded).toHaveBeenCalledTimes(2);

  fireEvent.click(screen.getByRole("button", { name: "Import spending" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(11));
  await screen.findByRole("button", {
    name: "Import spending from up to 10 images",
  });
  expect(uploaded.mock.calls.map(([file]) => file.name)).toEqual(
    files.slice(0, 10).map((file) => file.name),
  );
  expect(send.mock.calls[2]).toEqual(send.mock.calls[1]);
  uploaded.mockRestore();
});
