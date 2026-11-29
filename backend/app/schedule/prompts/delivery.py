import json
from datetime import datetime, timedelta

from sqlalchemy import DateTime, Interval, Select, func, literal, select, type_coerce
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session
from sqlalchemy.sql import ColumnElement

from app.auth.models import User
from app.core.config import Settings
from app.core.security import utc_now
from app.notifications.routing import deliver, pending_delivery
from app.notifications.schemas import NotificationSettings
from app.schedule.models import SchedulePlan
from app.schedule.prompts.models import PlanPrompt, PlanPromptDelivery
from app.schedule.prompts.service import refresh_prompts
from app.time_tracking.models import Activity


def plan_repeat_interval() -> ColumnElement[timedelta]:
    minutes = func.coalesce(User.notification_preferences["plan_repeat_minutes"].as_integer(), 2)
    return type_coerce(func.nullif(minutes, 0) * literal(timedelta(minutes=1)), Interval())


def next_plan_repeat() -> Select[tuple[datetime]]:
    return (
        select(
            func.greatest(
                PlanPromptDelivery.delivered_at + plan_repeat_interval(),
                PlanPromptDelivery.retry_at,
            )
        )
        .select_from(PlanPromptDelivery)
        .join(PlanPrompt, PlanPrompt.id == PlanPromptDelivery.prompt_id)
        .join(User, User.id == PlanPrompt.owner_id)
        .where(
            PlanPrompt.status == "pending",
            PlanPrompt.read_revision < PlanPrompt.revision,
            PlanPromptDelivery.revision == PlanPrompt.revision,
            PlanPromptDelivery.delivered_at.is_not(None),
            plan_repeat_interval().is_not(None),
        )
    )


def dispatch_plan_prompts(engine: Engine, origin: str, settings: Settings | None) -> None:
    now = utc_now()
    with Session(engine) as db:
        owners = db.scalars(
            select(SchedulePlan.owner_id).where(SchedulePlan.deleted_at.is_(None)).distinct()
        ).all()
        for owner_id in owners:
            refresh_prompts(db, owner_id, now)
            db.commit()
        prompts = db.scalars(
            select(PlanPrompt)
            .join(User, User.id == PlanPrompt.owner_id)
            .where(
                PlanPrompt.status == "pending",
                PlanPrompt.notify_at <= now,
                PlanPrompt.read_revision < PlanPrompt.revision,
                pending_delivery(
                    PlanPromptDelivery,
                    PlanPrompt,
                    PlanPrompt.owner_id,
                    now=now,
                    repeat_since=type_coerce(now - plan_repeat_interval(), DateTime(timezone=True)),
                ),
            )
            .order_by(PlanPrompt.notify_at)
            .limit(50)
            .with_for_update(of=PlanPrompt, skip_locked=True)
        ).all()
        groups: dict[tuple[object, ...], list[PlanPrompt]] = {}
        for prompt in prompts:
            key = (
                (prompt.owner_id, prompt.planned_start, prompt.notify_at)
                if prompt.phase == "start"
                else (prompt.id,)
            )
            groups.setdefault(key, []).append(prompt)
        for group in groups.values():
            group.sort(key=lambda item: (item.title, str(item.id)))
            deliver_group(db, group, origin, settings, now)
        db.commit()


def either(names: list[str]) -> str:
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} or {names[-1]}"


def deliver_group(
    db: Session, group: list[PlanPrompt], origin: str, settings: Settings | None, now: datetime
) -> None:
    """Plans starting at the same moment share one notification that offers each of them."""
    prompt, others = group[0], group[1:]
    user = db.get(User, prompt.owner_id)
    activity = db.get(Activity, prompt.activity_id)
    if user is None or activity is None or activity.archived:
        return
    preferences = NotificationSettings.model_validate(user.notification_preferences or {})
    if not preferences.enabled:
        return
    repeat_every = (
        timedelta(minutes=preferences.plan_repeat_minutes)
        if preferences.plan_repeat_minutes
        else None
    )
    plan = db.get(SchedulePlan, prompt.plan_id)
    alternatives: list[dict[str, str | int]] = []
    for other in others:
        other_activity = db.get(Activity, other.activity_id)
        if other_activity is None or other_activity.archived:
            continue
        alternatives.append(
            {
                "promptId": str(other.id),
                "revision": other.revision,
                "activityId": str(other_activity.id),
                "activityName": other_activity.name[:40],
                "title": other.title[:60],
            }
        )
        if len(alternatives) == 3:
            break
    switch = db.get(Activity, prompt.switch_activity_id) if prompt.switch_activity_id else None
    activity_name = activity.name[:60]
    switch_name = switch.name[:60] if switch else None
    names = [activity_name, *(str(item["activityName"]) for item in alternatives)]
    if prompt.phase == "end":
        title = f"{activity_name} has ended"
        body = (
            f"{prompt.title[:100]}. Switch to {switch_name}, stop tracking, or snooze."
            if switch
            else f"{prompt.title[:100]}. Stop tracking or snooze to keep going."
        )
    else:
        title = f"Time for {either(names)}"
        body = " · ".join([prompt.title[:100], *(str(item["title"]) for item in alternatives)])
    payload = json.dumps(
        {
            "kind": "plan",
            "phase": prompt.phase,
            "snoozeMinutes": preferences.snooze_minutes
            if preferences.snooze_minutes in {5, 10, 15, 30, 60}
            else 5,
            "promptId": str(prompt.id),
            "revision": prompt.revision,
            "alertAt": int(now.timestamp() * 1000),
            "activityId": str(activity.id),
            "activityName": activity_name,
            "title": title[:160],
            "body": body[:200],
            "alternatives": alternatives,
            "switchActivityId": str(switch.id) if switch else None,
            "switchActivityName": switch_name,
            "switchTitle": prompt.switch_title[:60] if switch and prompt.switch_title else None,
            "plannedStart": prompt.planned_start.isoformat(),
            "plannedEnd": prompt.planned_end.isoformat() if prompt.planned_end else None,
            "timezone": plan.timezone if plan else "UTC",
            "url": f"/schedule?prompt={prompt.id}",
        },
        ensure_ascii=False,
    )
    accepted = deliver(
        db,
        PlanPromptDelivery,
        prompt.id,
        prompt.revision,
        user.id,
        preferences,
        payload,
        origin=origin,
        settings=settings,
        repeat_every=repeat_every,
        now=now,
    )
    included = {item["promptId"] for item in alternatives}
    for other in (item for item in others if str(item.id) in included):
        deliver(
            db,
            PlanPromptDelivery,
            other.id,
            other.revision,
            user.id,
            preferences,
            "",
            origin=origin,
            settings=settings,
            covered=accepted,
            repeat_every=repeat_every,
            now=now,
        )
