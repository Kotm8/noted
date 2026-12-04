import { LogOut } from "lucide-react";
import { isAndroidPilot } from "../../../lib/android-pilot";
import { useLogout } from "../../auth/hooks/use-logout";
import { AppearancePanel } from "./appearance-panel";
import { AndroidAppUpdatesButton } from "./android-app-updates-button";
import { ServerPanel } from "./server-panel";
import { BackupsPanel } from "../../backups/components/backups-panel";
import { NotificationsPanel } from "../../notifications/notifications-panel";
import { TrackingSettings } from "../../time-tracking/components/tracking-settings";
import type { TrackingSection } from "../../time-tracking/components/tracking-settings";
import { FinanceSettingsPanel } from "../../finance/settings";
import { WatchAppearancePanel } from "../../wear/watch-panel";
import { DesktopAppPanel } from "../../desktop/desktop-app-panel";
import { DevicesPanel } from "./devices-panel";
import { NoteTemplatesPanel } from "../../templates/components/note-templates-panel";
import { AiSettingsPanel } from "../../ai/components/ai-settings-panel";
import { AiPromptsPanel } from "../../ai/components/ai-prompts-panel";
import { AiHistoryPanel } from "../../ai/components/ai-history-panel";
import {
  NutritionSettingsPanel,
  SavedMealsPanel,
} from "../../nutrition/settings-panels";
import {
  settingsSections,
  useVisibleSettingsSections,
  type Section,
} from "../settings-navigation";

export type { Section } from "../settings-navigation";

export function SettingsNavigation({
  section,
  onSelect,
}: {
  section: Section;
  onSelect: (section: Section) => void;
}) {
  const logout = useLogout();
  const sections = useVisibleSettingsSections();

  return (
    <nav className="settings-navigation" aria-label="Settings sections">
      {sections.map((value) => {
        const item = settingsSections[value];
        const Icon = item.icon;
        const nested = "nested" in item;
        return (
          <button
            key={value}
            className={nested ? "settings-nested" : undefined}
            aria-current={section === value ? "page" : undefined}
            onClick={() => onSelect(value)}
          >
            <Icon size={nested ? 15 : 16} />
            {item.label}
          </button>
        );
      })}
      {isAndroidPilot && <AndroidAppUpdatesButton />}
      <div className="settings-navigation-end">
        <button
          className="settings-signout"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          <LogOut size={16} />
          Sign out
        </button>
      </div>
    </nav>
  );
}

export function SettingsContent({
  section,
  trackingSection,
  spacious = false,
}: {
  section: Section;
  trackingSection?: TrackingSection;
  spacious?: boolean;
}) {
  return (
    <>
      {section === "appearance" ? (
        <AppearancePanel spacious={spacious} />
      ) : section === "notifications" ? (
        <NotificationsPanel />
      ) : section === "tracking" ? (
        <TrackingSettings initialSection={trackingSection} />
      ) : section === "templates" ? (
        <NoteTemplatesPanel />
      ) : section === "ai" ? (
        <AiSettingsPanel />
      ) : section === "ai-prompts" ? (
        <AiPromptsPanel />
      ) : section === "ai-history" ? (
        <AiHistoryPanel />
      ) : section === "nutrition" ? (
        <NutritionSettingsPanel />
      ) : section === "saved-meals" ? (
        <SavedMealsPanel />
      ) : section === "finance" ? (
        <FinanceSettingsPanel />
      ) : section === "server" ? (
        <ServerPanel />
      ) : section === "backups" ? (
        <BackupsPanel />
      ) : section === "devices" ? (
        <DevicesPanel />
      ) : section === "watch" ? (
        <WatchAppearancePanel />
      ) : (
        <DesktopAppPanel />
      )}
    </>
  );
}
