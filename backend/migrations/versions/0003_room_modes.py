"""Permit movie-free lounge rooms and custom room names."""
from alembic import op
import sqlalchemy as sa

revision = "0003_room_modes"
down_revision = "0002_admin_invites"
branch_labels = None
depends_on = None

def upgrade():
    bind = op.get_bind()
    columns = {col["name"]: col for col in sa.inspect(bind).get_columns("rooms")}
    if "name" not in columns or not columns["movie_id"]["nullable"]:
        with op.batch_alter_table("rooms") as batch:
            if "name" not in columns:
                batch.add_column(sa.Column("name", sa.String(80), nullable=True))
            if not columns["movie_id"]["nullable"]:
                batch.alter_column("movie_id", existing_type=sa.String(36), nullable=True)

def downgrade():
    # Existing lounge rooms must not be silently deleted.
    bind = op.get_bind()
    if bind.execute(sa.text("SELECT 1 FROM rooms WHERE movie_id IS NULL LIMIT 1")).first():
        raise RuntimeError("Cannot downgrade while movie-free lounge rooms exist")
    with op.batch_alter_table("rooms") as batch:
        batch.alter_column("movie_id", existing_type=sa.String(36), nullable=False)
        batch.drop_column("name")
