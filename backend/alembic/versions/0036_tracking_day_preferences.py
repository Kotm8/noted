import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0036_tracking_day_preferences"
down_revision = "0035_native_push_only"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "tracker_state",
        sa.Column("habit_day_start_minute", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "tracker_state",
        sa.Column(
            "weekday_templates",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column("tracker_state", "weekday_templates")
    op.drop_column("tracker_state", "habit_day_start_minute")
