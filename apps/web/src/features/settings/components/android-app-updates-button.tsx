import { ChevronRight, Download } from "lucide-react";
import { toast } from "sonner";
import { androidPilot } from "../../../lib/android-pilot";

export function AndroidAppUpdatesButton({
  phone = false,
}: {
  phone?: boolean;
}) {
  return (
    <button
      type="button"
      className={phone ? "phone-settings-row" : undefined}
      onClick={() => {
        void androidPilot.openAppUpdates().catch(() => {
          toast.error("Couldn't open app updates.");
        });
      }}
    >
      <Download size={phone ? 18 : 16} aria-hidden="true" />
      <span>App updates</span>
      {phone && <ChevronRight size={16} aria-hidden="true" />}
    </button>
  );
}
