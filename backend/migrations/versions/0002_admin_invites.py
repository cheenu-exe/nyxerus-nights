"""Enforce verified identities and private, email-bound invitations."""
from alembic import op
import sqlalchemy as sa
from app.db import RoomInvite

revision = "0002_admin_invites"
down_revision = "0001_initial"
branch_labels = None
depends_on = None

TABLES = ("users", "movies", "rooms", "participants", "playback_states", "messages", "room_invites")

def upgrade():
    bind = op.get_bind()
    # The initial migration uses current model metadata for fresh installs.
    if "email_verified" not in {col["name"] for col in sa.inspect(bind).get_columns("users")}:
        op.add_column("users", sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.false()))
    RoomInvite.__table__.create(bind, checkfirst=True)
    # Old rooms allowed code-only joins; close them without deleting history.
    op.execute("UPDATE rooms SET status = 'closed' WHERE status = 'open'")
    # Supabase browser clients must not bypass FastAPI's authorization.
    if bind.dialect.name == "postgresql":
        for table in TABLES:
            op.execute(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY')
            op.execute(f'REVOKE ALL ON TABLE "{table}" FROM PUBLIC')
            for role in ("anon", "authenticated"):
                if bind.execute(sa.text("SELECT 1 FROM pg_roles WHERE rolname = :role"), {"role": role}).scalar():
                    op.execute(f'REVOKE ALL ON TABLE "{table}" FROM "{role}"')

def downgrade():
    # Keep RLS and restricted grants enabled; a downgrade must not expose private data.
    op.drop_table("room_invites")
    op.drop_column("users", "email_verified")
