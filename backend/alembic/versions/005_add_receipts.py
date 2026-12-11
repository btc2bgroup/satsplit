"""Add itemized receipt bills

Revision ID: 005
Revises: 004
Create Date: 2026-12-11

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "005"
down_revision: Union[str, None] = "004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Receipt bills have no fixed head count: people join by claiming items.
    op.alter_column("bills", "num_people", existing_type=sa.Integer(), nullable=True)
    op.add_column("bills", sa.Column("charges", sa.Numeric(16, 2), nullable=False, server_default="0"))
    op.add_column("bills", sa.Column("tip", sa.Numeric(16, 2), nullable=False, server_default="0"))
    op.add_column("bills", sa.Column("host_token", sa.String(64), nullable=True))
    op.add_column("bills", sa.Column("has_photo", sa.Boolean(), nullable=False, server_default=sa.false()))

    op.create_table(
        "bill_items",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("bill_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("bills.id", ondelete="CASCADE"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("original_name", sa.String(200), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("total_price", sa.Numeric(16, 2), nullable=False),
    )
    op.create_index("ix_bill_items_bill_id", "bill_items", ["bill_id"])

    op.create_table(
        "item_claims",
        sa.Column("participant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("participants.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("item_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("bill_items.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("split_between", sa.Integer(), nullable=False),
    )
    op.create_index("ix_item_claims_item_id", "item_claims", ["item_id"])

    op.create_table(
        "receipt_photos",
        sa.Column("bill_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("bills.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("data", sa.LargeBinary(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("receipt_photos")
    op.drop_table("item_claims")
    op.drop_table("bill_items")
    op.drop_column("bills", "has_photo")
    op.drop_column("bills", "host_token")
    op.drop_column("bills", "tip")
    op.drop_column("bills", "charges")
    # Receipt bills cannot be represented in the old schema; keep their rows and
    # payment history rather than deleting them.
    op.execute("UPDATE bills SET num_people = 1 WHERE num_people IS NULL")
    op.alter_column("bills", "num_people", existing_type=sa.Integer(), nullable=False)
