"""speakers (gender), source_url, clone consent

Segment-level emotion / type / event live inside the existing `segments` JSON, so they need no
schema change; old rows simply read as type="speech", emotion="neutral".

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-07
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("transcriptions") as b:  # batch mode: also works on SQLite
        b.add_column(sa.Column("speakers", sa.JSON, nullable=False, server_default="[]"))
        b.add_column(sa.Column("source_url", sa.String(2000)))
        b.add_column(sa.Column("clone_consent_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    with op.batch_alter_table("transcriptions") as b:
        b.drop_column("clone_consent_at")
        b.drop_column("source_url")
        b.drop_column("speakers")
