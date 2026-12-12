from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

from sqlalchemy.dialects import postgresql

from app.models import Role
from app.services.requests import get_request


def test_request_lock_targets_only_the_request_table_for_postgresql() -> None:
    master_id = uuid4()
    request = SimpleNamespace(assigned_to=master_id)
    result = Mock()
    result.unique.return_value.scalar_one_or_none.return_value = request
    session = Mock()
    session.execute.return_value = result

    get_request(
        session,
        uuid4(),
        SimpleNamespace(id=master_id, organization_id=uuid4(), role=Role.MASTER),
        for_update=True,
    )

    statement = session.execute.call_args.args[0]
    sql = str(statement.compile(dialect=postgresql.dialect()))
    assert "FOR UPDATE OF requests" in sql
