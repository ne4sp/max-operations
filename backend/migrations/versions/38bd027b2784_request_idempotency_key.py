"""request idempotency key

Revision ID: 38bd027b2784
Revises: 38e4006803bb
Create Date: 2026-12-11 03:03:15.330087

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '38bd027b2784'
down_revision: Union[str, Sequence[str], None] = '38e4006803bb'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("requests") as batch_op:
        batch_op.add_column(sa.Column("idempotency_key", sa.String(length=128), nullable=True))
        batch_op.create_unique_constraint(
            "uq_request_idempotency_key", ["created_by", "idempotency_key"]
        )


def downgrade() -> None:
    with op.batch_alter_table("requests") as batch_op:
        batch_op.drop_constraint("uq_request_idempotency_key", type_="unique")
        batch_op.drop_column("idempotency_key")
