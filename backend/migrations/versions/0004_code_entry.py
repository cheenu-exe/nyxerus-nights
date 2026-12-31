"""Move previously password-protected open rooms to fresh code-only entry."""
from alembic import op
import secrets
import sqlalchemy as sa

revision = "0004_code_entry"
down_revision = "0003_room_modes"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    # Do not silently turn a formerly password-protected, already-shared code
    # into an access credential. Rotate those codes while keeping memberships,
    # playback, chat, and the room itself. Existing unprotected codes stay valid.
    protected = bind.execute(sa.text(
        "SELECT id FROM rooms WHERE status = 'open' AND password_hash IS NOT NULL"
    )).fetchall()
    for row in protected:
        code = secrets.token_hex(6).upper()
        while bind.execute(sa.text("SELECT 1 FROM rooms WHERE room_code = :code"), {"code": code}).first():
            code = secrets.token_hex(6).upper()
        bind.execute(sa.text("UPDATE rooms SET room_code = :code, password_hash = NULL WHERE id = :id"),
                     {"code": code, "id": row[0]})


def downgrade():
    # Original credentials cannot be recovered safely after rotation.
    pass
