from datetime import datetime
from typing import TYPE_CHECKING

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

if TYPE_CHECKING:
    from app.db.models import User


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

    xray.operations.update_user(user)

    report.user_data_reset_by_next(user=UserResponse.model_validate(user), user_admin=user.admin)


def review():
    now = datetime.utcnow()
    now_ts = now.timestamp()
    with GetDB() as db:
        for user in get_users(db, status=UserStatus.active):

            limited = user.data_limit and user.used_traffic >= user.data_limit
            expired = user.expire and user.expire <= now_ts

            if (
                (limited or expired)
                and user.next_plan is not None
                and (user.next_plan.fire_on_either or (limited and expired))
            ):
                try:
                    reset_user_by_next_report(db, user)
                except marzhelp_policy.MarzhelpPolicyError as exc:
                    if exc.code not in {
                        "queued_paid_renewal_forbidden",
                        "seat_plan_renewal_required",
                        "paid_reservation_activation_blocked",
                    }:
                        raise
                    # Do not let an unpaid queued renewal prevent normal
                    # limit/expiry enforcement for this or subsequent users.
                    logger.warning(
                        "Skipped unpaid queued renewal for user %s: %s",
                        user.username, exc.code,
                    )
                else:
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
