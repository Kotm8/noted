import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, X } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useAndroidBackLayer } from "../../lib/android-navigation";
import { ComicHalftone } from "./comic-halftone";

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  style,
  onOpenAutoFocus,
  backLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onOpenAutoFocus?: (event: Event) => void;
  backLabel?: string;
}) {
  useAndroidBackLayer(open, () => onOpenChange(false));
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content
          className={`modal-content ${className ?? ""}`}
          style={style}
          onOpenAutoFocus={onOpenAutoFocus}
        >
          {backLabel ? (
            <header className="channel-header modal-page-header">
              <ComicHalftone />
              <div className="channel-heading">
                <Dialog.Close className="icon-button" aria-label={backLabel}>
                  <ArrowLeft size={20} />
                </Dialog.Close>
                <Dialog.Title asChild>
                  <h1>{title}</h1>
                </Dialog.Title>
              </div>
            </header>
          ) : (
            <>
              <Dialog.Title className="modal-title">{title}</Dialog.Title>
              <Dialog.Close
                className="modal-close icon-button"
                aria-label="Close dialog"
              >
                <X size={18} />
              </Dialog.Close>
            </>
          )}
          <Dialog.Description
            className={backLabel ? "visually-hidden" : "modal-description"}
          >
            {description}
          </Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
