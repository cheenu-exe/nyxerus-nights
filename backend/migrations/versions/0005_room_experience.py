"""Private per-user recent theater activity and room system messages."""
from alembic import op
import sqlalchemy as sa
from app.db import WatchHistory

revision = "0005_room_experience"
down_revision = "0004_code_entry"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if "kind" not in {col["name"] for col in sa.inspect(bind).get_columns("messages")}:
        op.add_column("messages",sa.Column("kind",sa.String(12),nullable=False,server_default="chat"))
    WatchHistory.__table__.create(bind,checkfirst=True)
    if bind.dialect.name=="postgresql":
        op.execute('ALTER TABLE "watch_history" ENABLE ROW LEVEL SECURITY')
        op.execute('REVOKE ALL ON TABLE "watch_history" FROM PUBLIC')
        for role in ("anon","authenticated"):
            if bind.execute(sa.text("SELECT 1 FROM pg_roles WHERE rolname = :role"),{"role":role}).scalar():
                op.execute(f'REVOKE ALL ON TABLE "watch_history" FROM "{role}"')


def downgrade():
    # Keep history and messages rather than silently discard private user data.
    raise RuntimeError("Downgrade would discard room activity; take a database backup and migrate explicitly.")
