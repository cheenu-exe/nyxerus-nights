"""Add external video metadata and persistent scheduled rooms."""
from alembic import op
import sqlalchemy as sa

revision = "0006_cinema_features"
down_revision = "0005_room_experience"
branch_labels = None
depends_on = None

def upgrade():
    bind = op.get_bind()
    movies = {c["name"] for c in sa.inspect(bind).get_columns("movies")}
    for column in (
        sa.Column("source_url", sa.String(4000)),
        sa.Column("source_kind", sa.String(20), nullable=False, server_default="private"),
        sa.Column("genre", sa.String(80)),
        sa.Column("year", sa.Integer()),
        sa.Column("rating", sa.String(30)),
    ):
        if column.name not in movies:
            op.add_column("movies", column)
    rooms = {c["name"] for c in sa.inspect(bind).get_columns("rooms")}
    for key in ("scheduled_at", "started_at", "completed_at"):
        if key not in rooms:
            op.add_column("rooms", sa.Column(key, sa.DateTime(timezone=True)))
    if "ix_rooms_scheduled_at" not in {idx["name"] for idx in sa.inspect(bind).get_indexes("rooms")}:
        op.create_index("ix_rooms_scheduled_at", "rooms", ["scheduled_at"])

def downgrade():
    raise RuntimeError("Explicit migration required to preserve external movies and scheduled show history.")
