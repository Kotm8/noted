import {
  Apple,
  AppWindow,
  Archive,
  Bell,
  Bookmark,
  History,
  Layers,
  MessageSquareText,
  Palette,
  Server,
  Smartphone,
  Sparkles,
  Timer,
  Wallet,
  Watch,
} from "lucide-react";
import { useAiStatus, useNutritionEnabled } from "../ai/queries";
import { isDesktop } from "../desktop/connection-context";

export const settingsSections = {
  appearance: { label: "Appearance", icon: Palette },
  notifications: { label: "Notifications", icon: Bell },
  tracking: { label: "Time tracking", icon: Timer },
  templates: { label: "Note templates", icon: Layers },
  ai: { label: "AI", icon: Sparkles },
  "ai-prompts": {
    label: "Saved prompts",
    icon: MessageSquareText,
    nested: true,
  },
  "ai-history": { label: "History", icon: History, nested: true },
  nutrition: { label: "Nutrition", icon: Apple },
  "saved-meals": { label: "Saved meals", icon: Bookmark, nested: true },
  finance: { label: "Finance", icon: Wallet },
  server: { label: "Server", icon: Server },
  backups: { label: "Backups", icon: Archive },
  devices: { label: "Devices", icon: Smartphone },
  watch: { label: "Watch appearance", icon: Watch, nested: true },
  desktop: { label: "Desktop app", icon: AppWindow },
};

export type Section = keyof typeof settingsSections;

export function useVisibleSettingsSections() {
  const aiConnected = useAiStatus().data?.connected ?? false;
  const nutritionEnabled = useNutritionEnabled();
  return (Object.keys(settingsSections) as Section[]).filter((section) => {
    if (section === "nutrition") return aiConnected;
    if (section === "saved-meals") return aiConnected && nutritionEnabled;
    if (section === "desktop") return isDesktop;
    return true;
  });
}
