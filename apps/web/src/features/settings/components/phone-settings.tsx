import { ChevronRight, Layers, LogOut } from "lucide-react";
import { useState } from "react";
import { Modal } from "../../../components/ui/dialog";
import { useLogout } from "../../auth/hooks/use-logout";
import type { TrackingSection } from "../../time-tracking/components/tracking-settings";
import {
  settingsSections,
  useVisibleSettingsSections,
  type Section,
} from "../settings-navigation";
import { SettingsContent } from "./settings-sections";
import { AndroidAppUpdatesButton } from "./android-app-updates-button";

const preferences = [
  "appearance",
  "notifications",
  "tracking",
  "tools",
] as const;
const account = ["server", "devices", "watch", "backups"] as const;
const tools: readonly Section[] = [
  "templates",
  "ai",
  "ai-prompts",
  "ai-history",
  "nutrition",
  "saved-meals",
  "finance",
];

type Page = Section | "tools" | "directory";

const summaries: Partial<Record<Page, string>> = {
  appearance: "Theme and reading",
  notifications: "Delivery, quiet hours and repeats",
  tracking: "Activities and work schedule",
  server: "Connection, password and sessions",
  devices: "Watch pairing",
  "ai-history": "AI runs and rewrites",
};

export function PhoneSettings({
  initialTab,
  trackingSection,
  guardNavigation,
  onClose,
}: {
  initialTab?: Section;
  trackingSection?: TrackingSection;
  guardNavigation: (action: () => void) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState<Page>(
    initialTab && Object.hasOwn(settingsSections, initialTab)
      ? initialTab
      : "directory",
  );
  const logout = useLogout();
  const visibleSections = useVisibleSettingsSections();
  const visibleTools = tools.filter((section) =>
    visibleSections.includes(section),
  );
  const detail = page !== "directory" && page !== "tools";
  const backPage = detail && tools.includes(page) ? "tools" : "directory";
  const title = detail
    ? settingsSections[page].label
    : page === "tools"
      ? "Tools"
      : "Settings";
  const backLabel =
    page === "directory"
      ? "Close settings"
      : backPage === "tools"
        ? "Back to tools"
        : "Back to settings";

  function row(section: Section | "tools") {
    const item =
      section === "tools"
        ? { label: "Tools", icon: Layers }
        : settingsSections[section];
    const summary =
      section === "tools"
        ? visibleSections.includes("nutrition")
          ? "Templates, AI, Nutrition and Finance"
          : "Templates, AI and Finance"
        : summaries[section];
    const Icon = item.icon;
    return (
      <button
        key={section}
        type="button"
        className="phone-settings-row"
        onClick={() => setPage(section)}
      >
        <Icon size={18} aria-hidden="true" />
        <span>
          {item.label}
          {summary && <small>{summary}</small>}
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    );
  }

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open)
          guardNavigation(
            page === "directory" ? onClose : () => setPage(backPage),
          );
      }}
      className="phone-settings"
      title={title}
      description="Your account preferences and connected instance."
      backLabel={backLabel}
    >
      {detail ? (
        <div className="settings-content phone-settings-content" key={page}>
          <SettingsContent section={page} trackingSection={trackingSection} />
        </div>
      ) : (
        <nav
          className="phone-settings-content phone-settings-directory"
          aria-label={page === "tools" ? "Tools" : "Settings sections"}
          key={page}
        >
          {page === "tools" ? (
            visibleTools.map(row)
          ) : (
            <>
              <section>
                <h2>Preferences</h2>
                {preferences.map(row)}
                <AndroidAppUpdatesButton phone />
              </section>
              <section>
                <h2>Account</h2>
                {account.map(row)}
                <button
                  type="button"
                  className="phone-settings-row"
                  disabled={logout.isPending}
                  onClick={() => logout.mutate()}
                >
                  <LogOut size={18} aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </section>
            </>
          )}
        </nav>
      )}
    </Modal>
  );
}
