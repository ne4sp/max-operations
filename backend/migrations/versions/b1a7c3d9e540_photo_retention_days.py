"""add organization photo retention setting

Revision ID: b1a7c3d9e540
Revises: 38bd027b2784
Create Date: 2026-12-12 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b1a7c3d9e540"
down_revision: Union[str, Sequence[str], None] = "38bd027b2784"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("organizations") as batch_op:
        batch_op.add_column(
            sa.Column(
                "photo_retention_days",
                sa.Integer(),
                server_default="7",
                nullable=False,
            )
        )
        batch_op.create_check_constraint(
            "ck_organizations_photo_retention_days",
            "photo_retention_days IN (7, 30, 90, 365)",
        )


def downgrade() -> None:
    with op.batch_alter_table("organizations") as batch_op:
        batch_op.drop_constraint(
            "ck_organizations_photo_retention_days",
            type_="check",
        )
        batch_op.drop_column("photo_retention_days")
