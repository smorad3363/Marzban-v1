"""Refresh shared quotas at Tehran midnight and catch up after downtime."""
from datetime import datetime, timezone
from app import scheduler
from app.db import GetDB
from app.utils.trials import refresh_period


def refresh_trials():
    with GetDB() as db:
        refresh_period(db)
        db.commit()


scheduler.add_job(refresh_trials, "cron", minute="*", second=0, coalesce=True,
                  next_run_time=datetime.now(timezone.utc), max_instances=1)
