import type { WritingNudgeSettings } from "../writing-nudges/types";

export const activityIcons = [
  "Code2",
  "BookOpen",
  "BriefcaseBusiness",
  "Trees",
  "Coffee",
  "Laptop",
  "Moon",
  "Sun",
  "Flag",
  "Activity",
] as const;
export type ActivityIconName = (typeof activityIcons)[number];
export interface Activity {
  id: string;
  name: string;
  icon: ActivityIconName;
  color: string;
  archived: boolean;
  position: number;
  revision: number;
  writing_nudge?: WritingNudgeSettings | null;
}
export interface TimeSession {
  id: string;
  activity_id: string;
  started_at: string;
  ended_at: string | null;
  revision: number;
}
export interface WorkSchedule {
  mode: "weekly" | "cycle";
  off_weekdays: number[];
  work_days: number;
  off_days: number;
  cycle_start: string | null;
  overrides: Record<string, "work" | "off">;
}
export interface TrackingPreferences {
  start_minute: number;
  end_minute: number;
  timezone: string;
  habit_day_start_minute?: number;
  weekday_templates?: Partial<Record<number, string>>;
  work_schedule?: WorkSchedule;
}
export interface Tracker {
  revision: number;
  active: TimeSession | null;
  paused_activity_id: string | null;
  elapsed_seconds: number;
  server_time: string;
  preferences: TrackingPreferences;
}
export type TrackerAction = "start" | "pause" | "resume" | "stop";
