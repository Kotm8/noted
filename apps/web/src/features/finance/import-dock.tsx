import { useRef, useState } from "react";
import { ImagePlus, LoaderCircle, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { Select } from "../../components/ui/select";
import { DatePicker } from "../../components/ui/date-picker";
import { Notice } from "../../components/ui/notice";
import { Modal } from "../../components/ui/dialog";
import { request } from "../../lib/http";
import { financeApi, photoUrl, useFinanceAction } from "./api";
import {
  itemsOf,
  MAX_FINANCE_PHOTOS,
  type FinanceBoard,
  type Item,
} from "./types";
import type { EditorTarget } from "./editor";

interface ImportFields {
  status: string;
  entries: { id: string; revision: number }[];
  photo_ids: string[];
  pending: {
    index: number;
    fields: Record<string, unknown>;
    reason: string;
    status: string;
    occurrence_ids: string[];
  }[];
  skipped: number;
  note: string;
}

interface ImportImage {
  file: File;
  requestId: string;
  photoId?: string;
}

export function ImportDock({
  board,
  onEdit,
}: {
  board: FinanceBoard;
  onEdit: (target: EditorTarget) => void;
}) {
  const [images, setImages] = useState<ImportImage[]>([]);
  const [account, setAccount] = useState(
    board.settings.default_account_id ?? "",
  );
  const [day, setDay] = useState(board.today);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [resultIds, setResultIds] = useState<string[]>([]);
  const [history, setHistory] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const action = useFinanceAction();
  const imports = itemsOf<ImportFields>(board, "import");
  const busy = progress !== null;

  function chooseImages(files: FileList) {
    if (busy) return;
    const pictures = Array.from(files).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (!pictures.length) return;
    if (pictures.length > MAX_FINANCE_PHOTOS) {
      setError(`Choose up to ${MAX_FINANCE_PHOTOS} images at once.`);
      return;
    }
    setImages(
      pictures.map((file) => ({ file, requestId: crypto.randomUUID() })),
    );
    setHistory(false);
    setResultIds([]);
    setError("");
  }

  function resetRequestIds() {
    setImages((current) =>
      current.map((image) => ({ ...image, requestId: crypto.randomUUID() })),
    );
  }

  async function upload() {
    if (!images.length || busy) return;
    setError("");
    const processed = new Map<
      string,
      { entries: unknown[]; pending: unknown[] }
    >();
    let remaining: ImportImage[] = [];
    for (const [index, image] of images.entries()) {
      setProgress(index + 1);
      let photoId = image.photoId;
      try {
        photoId ??= (await financeApi.photo(image.file)).id;
        const result = await request<{
          id: string;
          entries: unknown[];
          pending: unknown[];
        }>("/finance/imports", "POST", {
          request_id: image.requestId,
          photo_id: photoId,
          account_id: account,
          day,
        });
        processed.set(result.id, result);
      } catch (error) {
        remaining = [{ ...image, photoId }, ...images.slice(index + 1)];
        setError(`${image.file.name}: ${(error as Error).message}`);
        break;
      }
    }
    if (processed.size) {
      setResultIds((current) =>
        Array.from(new Set([...current, ...processed.keys()])),
      );
      const results = [...processed.values()];
      const recorded = results.reduce(
        (sum, item) => sum + item.entries.length,
        0,
      );
      const pending = results.reduce(
        (sum, item) => sum + item.pending.length,
        0,
      );
      await client.invalidateQueries({ queryKey: ["finance"] });
      toast.success(
        `${recorded} transactions recorded${pending ? `, ${pending} need review` : ""}`,
      );
    }
    setImages(remaining);
    setProgress(null);
  }
  function review(batch: Item<ImportFields>) {
    return (
      <section className="finance-import-result" key={batch.id}>
        <div className="finance-section-heading">
          <h3>
            {batch.fields.status === "undone"
              ? "Import undone"
              : `${batch.fields.entries.length} transactions recorded`}
          </h3>
          <div>
            {batch.fields.status !== "undone" && (
              <Button
                size="small"
                variant="ghost"
                disabled={action.isPending}
                onClick={() =>
                  action.mutate({
                    entity: "import",
                    operation: "undo",
                    id: batch.id,
                    revision: batch.revision,
                  })
                }
              >
                Undo import
              </Button>
            )}
            <button
              className="icon-button"
              aria-label="Close import result"
              onClick={() => {
                setResultIds((current) =>
                  current.filter((id) => id !== batch.id),
                );
                setHistory(false);
              }}
            >
              <X size={15} />
            </button>
          </div>
        </div>
        {batch.fields.note && <p>{batch.fields.note}</p>}
        {batch.fields.skipped > 0 && (
          <p>
            {batch.fields.skipped} pending, cancelled or failed payments
            skipped.
          </p>
        )}
        {batch.fields.status !== "undone" &&
          batch.fields.pending
            .filter((item) => item.status === "pending")
            .map((item) => (
              <div className="finance-import-pending" key={item.index}>
                <div>
                  <strong>
                    {String(item.fields.name || "Unclear transaction")}
                  </strong>
                  <span>{item.reason}</span>
                </div>
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() =>
                    onEdit({
                      entity: "entry",
                      fields: item.fields,
                      importContext: {
                        id: batch.id,
                        revision: batch.revision,
                        index: item.index,
                        occurrenceIds: item.occurrence_ids,
                      },
                    })
                  }
                >
                  Review
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={action.isPending}
                  onClick={() =>
                    action.mutate({
                      entity: "import",
                      operation: "update",
                      id: batch.id,
                      revision: batch.revision,
                      fields: { index: item.index, skip: true },
                    })
                  }
                >
                  Skip
                </Button>
              </div>
            ))}
        {batch.fields.photo_ids[0] && (
          <Button
            variant="ghost"
            size="small"
            onClick={() => setSource(batch.fields.photo_ids[0])}
          >
            View source image
          </Button>
        )}
      </section>
    );
  }
  return (
    <div className="finance-import-area">
      {source && (
        <Modal
          open
          title="Source image"
          description="The original photo for this import."
          onOpenChange={(open) => {
            if (!open) setSource(null);
          }}
        >
          <img
            className="finance-source-photo"
            src={photoUrl(source)}
            alt="Imported spending"
          />
        </Modal>
      )}
      {images.length > 0 ? (
        <div className="finance-import-confirm">
          <div className="finance-section-heading">
            <h3 aria-live="polite">
              {busy
                ? `Reading image ${progress} of ${images.length}…`
                : `${images.length} ${images.length === 1 ? "image" : "images"} selected`}
            </h3>
            <button
              className="icon-button"
              disabled={busy}
              aria-label="Cancel image import"
              onClick={() => {
                setImages([]);
                setError("");
              }}
            >
              <X size={16} />
            </button>
          </div>
          <p>
            Clear new entries will be recorded. Unclear amounts and possible
            duplicates will wait for review.
          </p>
          {!busy && (
            <ul className="finance-import-files">
              {images.map((image) => (
                <li key={image.requestId}>
                  <span>{image.file.name}</span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${image.file.name}`}
                    onClick={() => {
                      setImages((current) =>
                        current.filter(
                          (item) => item.requestId !== image.requestId,
                        ),
                      );
                      setError("");
                    }}
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <fieldset className="finance-import-options" disabled={busy}>
            {board.accounts.filter((item) => !item.archived).length > 1 && (
              <Select
                label="Import account"
                value={account}
                options={board.accounts
                  .filter((item) => !item.archived)
                  .map((item) => ({ value: item.id, label: item.name }))}
                onChange={(value) => {
                  setAccount(value);
                  resetRequestIds();
                }}
              />
            )}
            <DatePicker
              label="Spending date"
              value={day}
              onChange={(value) => {
                setDay(value);
                resetRequestIds();
              }}
            />
            <Button disabled={busy} onClick={() => void upload()}>
              {busy ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Upload size={16} />
              )}
              Import spending
            </Button>
          </fieldset>
        </div>
      ) : (
        <div
          className="finance-import-dock"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            chooseImages(event.dataTransfer.files);
          }}
        >
          <button
            disabled={busy}
            onClick={() => {
              picker.current?.click();
              setHistory(false);
            }}
          >
            <ImagePlus size={18} />
            <span>Import spending from up to {MAX_FINANCE_PHOTOS} images</span>
            <Upload size={16} />
          </button>
          {imports.length > 0 && (
            <button
              onClick={() => {
                setHistory(!history);
                setResultIds([]);
              }}
            >
              Imports
            </button>
          )}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {resultIds.map((id) => {
        const result = imports.find((item) => item.id === id);
        return result ? review(result) : null;
      })}
      {history && imports.slice().reverse().slice(0, 10).map(review)}
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          if (event.currentTarget.files)
            chooseImages(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
    </div>
  );
}
