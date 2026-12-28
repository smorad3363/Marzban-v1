"""Buyer facts and range scans. Historical rows never use current rates."""
import sqlalchemy as sa
from alembic import op

revision = "817bd423c0af"
down_revision = "6fe031aa82cb"
branch_labels = depends_on = None

TABLES = ["admin_money_transactions", "admin_credit_transfers", "marzhelp_accounting_transactions"]


def upgrade():
    from app.db.models import SaleFact
    db = op.get_bind()
    SaleFact.__table__.create(db, checkfirst=True)
    for table in TABLES:
        name = "ix_report_" + table
        if name not in {i["name"] for i in sa.inspect(db).get_indexes(table)}:
            op.create_index(name, table, ["created_at", "admin_id" if table != TABLES[1] else "adjusted_admin_id"])
    if db.dialect.name != "mysql":
        return
    db.execute(sa.text("""
    INSERT INTO sale_facts(source,created_at,admin_id,group_id,plan_id,kind,category,mode,
                            tariff,charged,days,volume,incomplete)
    SELECT concat('plan-money:',p.idempotency_key) COLLATE utf8mb4_unicode_ci,p.created_at,p.buyer_admin_id,p.access_group_id,
      v.tariff_id,coalesce(a.operation_type,if(r.id is null,'unknown','reserve')),
      CASE WHEN t.is_trial THEN 'trial'
           WHEN p.billing_snapshot->>'$.settlement'='time' THEN 'time'
           WHEN p.billing_snapshot->>'$.settlement'='usage' THEN 'metered'
           WHEN m.delta_toman<0 OR cast(p.billing_snapshot->>'$.charged_toman' as signed)>0 THEN 'paid'
           WHEN p.billing_snapshot->>'$.waived'='true' THEN 'waived'
           WHEN p.price_toman=0 THEN 'free' ELSE 'uncharged' END,
      CASE p.billing_snapshot->>'$.settlement' WHEN 'time' THEN 'USER_CREDIT' WHEN 'usage' THEN 'USED_TRAFFIC'
           ELSE if(m.id is null,null,'ALLOCATED_TRAFFIC') END,
      p.price_toman,coalesce(-m.delta_toman,cast(p.billing_snapshot->>'$.charged_toman' as signed),0),
      coalesce(cast(p.billing_snapshot->>'$.days' as signed),0),t.data_limit,1
    FROM plan_tariff_purchases p JOIN plan_template_versions t ON t.id=p.template_version_id
      JOIN plan_tariff_versions v ON v.id=p.tariff_version_id
      LEFT JOIN user_plan_assignments a ON a.id=p.assignment_id
      LEFT JOIN plan_tariff_reservations r ON r.purchase_id=p.id
      LEFT JOIN admin_money_transactions m ON m.operation_key=concat('plan-money:',p.idempotency_key) COLLATE utf8mb4_unicode_ci
        AND m.admin_id=p.buyer_admin_id
    WHERE coalesce(a.operation_type,'unknown') NOT IN ('transfer','reserve_activate')
      AND NOT EXISTS (SELECT 1 FROM sale_facts f WHERE f.source=concat('plan-money:',p.idempotency_key) COLLATE utf8mb4_unicode_ci)
    """))
    db.execute(sa.text("""
    INSERT INTO sale_facts(source,created_at,admin_id,plan_id,kind,category,mode,charged,volume,incomplete)
    SELECT m.operation_key,m.created_at,m.admin_id,m.plan_id,
      if(m.operation_type='form_create','form',substring(m.operation_type,6)),
      'paid','ALLOCATED_TRAFFIC',-m.delta_toman,coalesce(m.details->>'$.quota_bytes',0),1
    FROM admin_money_transactions m WHERE m.operation_type IN ('form_create','plan_create','plan_renew','plan_reserve')
      AND m.delta_toman<0 AND NOT EXISTS (SELECT 1 FROM sale_facts f WHERE f.source=m.operation_key COLLATE utf8mb4_unicode_ci)
    """))
    db.execute(sa.text("""
    INSERT INTO sale_facts(source,created_at,admin_id,group_id,plan_id,kind,category,mode,refunded,incomplete)
    SELECT m.operation_key,m.created_at,m.admin_id,f.group_id,f.plan_id,f.kind,'refund',f.mode,m.delta_toman,1
    FROM admin_money_transactions m JOIN admin_money_transactions old_tx
      ON old_tx.id=cast(m.details->>'$.source_transaction_id' as unsigned)
    JOIN sale_facts f ON f.source=old_tx.operation_key COLLATE utf8mb4_unicode_ci AND f.admin_id=m.admin_id
    WHERE m.operation_type='purchase_refund' AND m.delta_toman>0
      AND NOT EXISTS (SELECT 1 FROM sale_facts x WHERE x.source=m.operation_key COLLATE utf8mb4_unicode_ci)
    """))
    db.execute(sa.text("""
    INSERT INTO sale_facts(source,created_at,admin_id,group_id,kind,category,mode,days,incomplete)
    SELECT operation_key,created_at,admin_id,details->>'$.group_id','form','time','USER_CREDIT',
           details->>'$.days',1 FROM marzhelp_accounting_transactions m
    WHERE operation_type='time_form' AND NOT EXISTS (SELECT 1 FROM sale_facts f WHERE f.source=m.operation_key COLLATE utf8mb4_unicode_ci)
    """))


    # Unpriced historical assignments have no reliable buyer snapshot. Only
    # retain self-service records when the creation audit identifies the actor
    # and no delegated owner was recorded. Do not fetch today's user or rate.
    db.execute(sa.text("""
    INSERT INTO sale_facts(source,created_at,admin_id,plan_id,kind,category,volume,incomplete)
    SELECT concat('plan-money:',a.idempotency_key),a.created_at,a.actor_admin_id,a.plan_id,
           'create',if(a.is_trial,'trial','unknown'),v.data_limit,1
    FROM user_plan_assignments a JOIN admin_user_plan_versions v ON v.id=a.version_id
    WHERE a.operation_type='create'
      AND EXISTS (SELECT 1 FROM admin_audit_logs l WHERE l.action='user.create_from_plan'
         AND l.admin_id=a.actor_admin_id AND l.status='success'
         AND l.details->>'$.idempotency_key'=a.idempotency_key COLLATE utf8mb4_unicode_ci
         AND l.details->'$.owner_admin_id' IS NULL)
      AND NOT EXISTS (SELECT 1 FROM sale_facts f WHERE f.source=concat('plan-money:',a.idempotency_key) COLLATE utf8mb4_unicode_ci)
    """))
    db.execute(sa.text("""
    INSERT INTO sale_facts(source,created_at,admin_id,kind,category,volume,incomplete)
    SELECT concat('audit-form:',l.id),l.created_at,l.admin_id,'form','unknown',
           coalesce(cast(nullif(l.new_value->>'$.data_limit','null') as unsigned),0),1
    FROM admin_audit_logs l WHERE l.action='user.create' AND l.status='success'
      AND l.new_value->>'$.admin'=l.admin_username COLLATE utf8mb4_unicode_ci
      AND l.admin_id IS NOT NULL AND l.target_id REGEXP '^[0-9]+$'
      AND NOT EXISTS (SELECT 1 FROM admin_money_transactions m WHERE
        m.operation_key=concat('form-money:create:',l.target_id) COLLATE utf8mb4_unicode_ci)
      AND NOT EXISTS (SELECT 1 FROM marzhelp_accounting_transactions t WHERE t.operation_type='time_form'
        AND t.admin_id=l.admin_id AND t.user_id=cast(l.target_id as unsigned))
      AND NOT EXISTS (SELECT 1 FROM sale_facts f WHERE f.source=concat('audit-form:',l.id))
    """))



def downgrade():
    db = op.get_bind()
    if db.scalar(sa.text("SELECT COUNT(*) FROM sale_facts")):
        raise RuntimeError("Restore a validated backup to retain buyer history")
    for table in TABLES:
        op.drop_index("ix_report_" + table, table_name=table)
    op.drop_table("sale_facts")
