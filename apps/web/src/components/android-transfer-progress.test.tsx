import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { AndroidTransferProgress } from "./android-transfer-progress";

type TransferListener = (transfer: {
  id: string;
  direction: "download";
  bytes: number;
  total: number;
}) => void;

const { addListener, toast, dismiss } = vi.hoisted(() => ({
  addListener: vi
    .fn<
      (
        event: string,
        listener: TransferListener,
      ) => Promise<{ remove: () => void }>
    >()
    .mockResolvedValue({ remove: vi.fn() }),
  toast: vi.fn<(content: ReactNode) => void>(),
  dismiss: vi.fn(),
}));

vi.mock("../lib/android-pilot", () => ({
  isAndroidPilot: true,
  androidPilot: { addListener },
}));

vi.mock("sonner", () => ({ toast: Object.assign(toast, { dismiss }) }));

it("shows an indeterminate download until the total size is known", () => {
  render(<AndroidTransferProgress />);
  const notify = addListener.mock.calls[0][1];
  const transfer = {
    id: "fixture",
    direction: "download" as const,
    bytes: 100,
  };
  notify({ ...transfer, total: -1 });
  notify({ ...transfer, bytes: 200, total: -1 });
  expect(toast).toHaveBeenCalledTimes(1);
  const progress = render(<>{toast.mock.calls[0][0]}</>);
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("value");
  expect(progress.container).not.toHaveTextContent("100%");

  notify({ ...transfer, total: 400 });
  progress.rerender(<>{toast.mock.calls[1][0]}</>);
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "25");
});
