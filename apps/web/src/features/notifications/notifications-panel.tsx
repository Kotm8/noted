import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Notice } from "../../components/ui/notice";
import { notificationsApi, type NotificationPreferences } from "./api";
import { AndroidNotificationsPanel } from "./android-notifications-panel";
import { Select } from "../../components/ui/select";
import { TimeField } from "../schedule/components/time-field";

export function NotificationsPanel() {
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ["notification-settings"],
    queryFn: notificationsApi.settings,
  });
  const [minutes, setMinutes] = useState<string | null>(null);
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pending.current), []);
  const save = useMutation({
    scope: { id: "notification-settings" },
    mutationFn: notificationsApi.save,
    onMutate: (values) => {
      const previous = client.getQueryData<NotificationPreferences>([
        "notification-settings",
      ]);
      client.setQueryData(["notification-settings"], values);
      return { previous };
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["notification-settings"] });
    },
    onError: (error, _values, context) => {
      if (context?.previous)
        client.setQueryData(["notification-settings"], context.previous);
      toast.error(error.message);
    },
  });
  return (
    <section className="settings-panel">
      <h2>Notifications</h2>
      <p>
        Reminder settings follow your account. Notifications are delivered to
        your Android phone and watch.
      </p>
      {settings.isError && (
        <Notice tone="error">{settings.error.message}</Notice>
      )}
      {settings.data && (
        <div className="management-form">
          <label>
            Default snooze (minutes)
            <input
              type="number"
              min={1}
              max={10080}
              required
              value={minutes ?? settings.data.snooze_minutes}
              onChange={(event) => {
                const text = event.target.value;
                const value = Number(text);
                setMinutes(text);
                window.clearTimeout(pending.current);
                if (!Number.isInteger(value) || value < 1 || value > 10080)
                  return;
                pending.current = window.setTimeout(() => {
                  save.mutate({ ...settings.data!, snooze_minutes: value });
                  setMinutes(null);
                }, 600);
              }}
            />
          </label>
          <label className="notification-enabled">
            <input
              type="checkbox"
              checked={settings.data.enabled}
              disabled={save.isPending}
              onChange={(event) =>
                save.mutate({
                  ...settings.data!,
                  enabled: event.target.checked,
                })
              }
            />
            Enable reminder delivery on all devices
          </label>
          <label>
            Planned activity notification
            <Select
              label="Default planned activity notification"
              value={String(settings.data.plan_notice_minutes ?? 0)}
              options={[
                { value: "10", label: "10 minutes before" },
                { value: "5", label: "5 minutes before" },
                { value: "1", label: "1 minute before" },
                { value: "0", label: "At the start" },
              ]}
              onChange={(value) =>
                save.mutate({
                  ...settings.data!,
                  plan_notice_minutes: Number(value) as 0 | 1 | 5 | 10,
                })
              }
            />
          </label>
          <label>
            Repeat unanswered activity prompts
            <Select
              label="Repeat unanswered activity prompts"
              value={String(settings.data.plan_repeat_minutes ?? 2)}
              options={[
                { value: "0", label: "Off" },
                { value: "1", label: "Every minute" },
                ...[2, 5, 10, 15, 30, 60].map((minutes) => ({
                  value: String(minutes),
                  label: `Every ${minutes} minutes`,
                })),
              ]}
              onChange={(value) =>
                save.mutate({
                  ...settings.data!,
                  plan_repeat_minutes: Number(
                    value,
                  ) as NotificationPreferences["plan_repeat_minutes"],
                })
              }
            />
          </label>
          <fieldset className="quiet-hours">
            <label className="notification-enabled">
              <input
                type="checkbox"
                checked={settings.data.quiet_hours ?? false}
                onChange={(event) =>
                  save.mutate({
                    ...settings.data!,
                    quiet_hours: event.target.checked,
                  })
                }
              />
              Quiet hours
            </label>
            {settings.data.quiet_hours && (
              <div className="quiet-hours-times">
                <TimeField
                  label="From"
                  value={settings.data.quiet_start_minute ?? 1320}
                  onChange={(minute) => {
                    if (minute !== (settings.data!.quiet_end_minute ?? 480))
                      save.mutate({
                        ...settings.data!,
                        quiet_start_minute: minute,
                      });
                  }}
                />
                <TimeField
                  label="Until"
                  value={settings.data.quiet_end_minute ?? 480}
                  onChange={(minute) => {
                    if (minute !== (settings.data!.quiet_start_minute ?? 1320))
                      save.mutate({
                        ...settings.data!,
                        quiet_end_minute: minute,
                      });
                  }}
                />
              </div>
            )}
            <small className="settings-hint">
              Notifications wait on every device, including the watch, and
              arrive when quiet hours end. Times use your calendar timezone.
            </small>
          </fieldset>
          <p className="settings-hint" role="status">
            {save.isPending ? "Saving..." : ""}
          </p>
        </div>
      )}
      <AndroidNotificationsPanel
        preferences={settings.data}
        onChange={(values) => save.mutate(values)}
        saving={save.isPending}
      />
    </section>
  );
}
