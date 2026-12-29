from datetime import datetime, timezone
from itertools import chain

from sqlalchemy.orm import Session

from app import logger, scheduler, xray
from app.db import (GetDB, get_notification_reminder, get_users,
                    update_user_status, reset_user_by_next)
from app.db.crud import activate_waiting_user
from app.models.user import ReminderType, UserResponse, UserStatus
from app.utils import marzhelp_policy, report
from app.utils.helpers import (calculate_expiration_days,
                               calculate_usage_percent)
from config import (JOB_REVIEW_USERS_INTERVAL, NOTIFY_DAYS_LEFT,
                    NOTIFY_REACHED_USAGE_PERCENT, WEBHOOK_ADDRESS)

from app.db.models import User
from app.db.tariff_models import PlanTariffReservation


def add_notification_reminders(db: Session, user: "User", now: datetime = datetime.utcnow()) -> None:
    if user.data_limit:
        usage_percent = calculate_usage_percent(user.used_traffic, user.data_limit)

        for percent in sorted(NOTIFY_REACHED_USAGE_PERCENT, reverse=True):
            if usage_percent >= percent:
                if not get_notification_reminder(db, user.id, ReminderType.data_usage, threshold=percent):
                    report.data_usage_percent_reached(
                        db, usage_percent, UserResponse.model_validate(user),
                        user.id, user.expire, threshold=percent
                    )
                break

    if user.expire:
        expire_days = calculate_expiration_days(user.expire)

        for days_left in sorted(NOTIFY_DAYS_LEFT):
            if expire_days <= days_left:
                if not get_notification_reminder(db, user.id, ReminderType.expiration_date, threshold=days_left):
                    report.expire_days_reached(
                        db, expire_days, UserResponse.model_validate(user),
                        user.id, user.expire, threshold=days_left
                    )
                break


def reset_user_by_next_report(db: Session, user: "User"):
    user = reset_user_by_next(db, user)
    if user is None:
        return
    xray.operations.update_user(user)

    report.user_data_reset_by_next(user=UserResponse.model_validate(user), user_admin=user.admin)


def review():
    now = datetime.utcnow()
    now_ts = now.replace(tzinfo=timezone.utc).timestamp()
    with GetDB() as db:
        # A paid renewal may have been blocked by a temporary account hold.
        # Retry only pending paid rows, never manually disabled services.
        retries = (db.query(User)
                   .join(PlanTariffReservation, PlanTariffReservation.pending_user_id == User.id)
                   .filter(User.status.in_([UserStatus.expired, UserStatus.limited]))
                   .all())
        for user in chain(retries, get_users(db, status=UserStatus.active)):
            if user.status not in (UserStatus.active, UserStatus.expired, UserStatus.limited):
                continue
            if (user.status != UserStatus.active or
                    (user.data_limit and user.used_traffic >= user.data_limit) or
                    (user.expire and user.expire <= now_ts)):
                db.refresh(user, with_for_update=True)
                if user.status not in (UserStatus.active, UserStatus.expired, UserStatus.limited):
                    db.rollback()
                    continue
            retry = user.status in (UserStatus.expired, UserStatus.limited)
            limited = user.data_limit and user.used_traffic >= user.data_limit
            expired = user.expire and user.expire <= now_ts

            if (
                (retry or limited or expired)
                and user.next_plan is not None
                and (user.next_plan.fire_on_either or (limited and expired))
            ):
                try:
                    reset_user_by_next_report(db, user)
                except marzhelp_policy.MarzhelpPolicyError as exc:
                    db.rollback()
                    logger.warning("Queued renewal deferred for user %s: %s", user.username, exc.code)
                    if retry:
                        continue
                    db.refresh(user, with_for_update=True)
                    if user.status != UserStatus.active:
                        db.rollback()
                        continue
                    limited = user.data_limit and user.used_traffic >= user.data_limit
                    expired = user.expire and user.expire <= now_ts
                else:
                    continue

            if retry:
                db.rollback()
                continue
            if limited:
                status = UserStatus.limited
            elif expired:
                status = UserStatus.expired
            else:
                if WEBHOOK_ADDRESS:
                    add_notification_reminders(db, user, now)
                continue

            xray.operations.remove_user(user)
            update_user_status(db, user, status)

            report.status_change(username=user.username, status=status,
                                 user=UserResponse.model_validate(user), user_admin=user.admin)

            logger.info(f"User \"{user.username}\" status changed to {status}")

        for user in get_users(db, status=UserStatus.on_hold):
            try:
                activated = activate_waiting_user(db, user, now)
            except marzhelp_policy.MarzhelpPolicyError as exc:
                db.rollback()
                logger.warning("Skipped on-hold activation for user %s: %s", user.username, exc.code)
                continue
            if activated is None:
                continue
            report.status_change(username=activated.username, status=UserStatus.active,
                                 user=UserResponse.model_validate(activated), user_admin=activated.admin)
            logger.info("User %s activated after first use or configured timeout", activated.username)


scheduler.add_job(review, 'interval',
                  seconds=JOB_REVIEW_USERS_INTERVAL,
                  coalesce=True, max_instances=1)
