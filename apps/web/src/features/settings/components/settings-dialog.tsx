import { useState } from "react";
import { Modal } from "../../../components/ui/dialog";
import type { TrackingSection } from "../../time-tracking/components/tracking-settings";
import { PhoneSettings } from "./phone-settings";
import {
  SettingsNavigation,
  SettingsContent,
  type Section,
} from "./settings-sections";
export type { Section } from "./settings-sections";

export function SettingsDialog({
  onClose,
  initialTab,
  trackingSection,
  phone,
  guardNavigation,
}: {
  onClose: () => void;
  initialTab?: Section;
  trackingSection?: TrackingSection;
  phone: boolean;
  guardNavigation: (action: () => void) => void;
}) {
  const [section, setSection] = useState<Section>(initialTab ?? "appearance");
  if (phone)
    return (
      <PhoneSettings
        initialTab={initialTab}
        trackingSection={trackingSection}
        guardNavigation={guardNavigation}
        onClose={onClose}
      />
    );

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="settings-dialog"
      title="Settings"
      description="Your account preferences and connected instance."
    >
      <div className="settings-layout">
        <SettingsNavigation section={section} onSelect={setSection} />
        <div className="settings-content" key={section}>
          <SettingsContent
            section={section}
            trackingSection={trackingSection}
          />
        </div>
      </div>
    </Modal>
  );
}
