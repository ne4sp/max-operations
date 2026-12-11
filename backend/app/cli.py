import argparse
from getpass import getpass
from uuid import UUID

from sqlalchemy import select

from app.core.security import hash_password
from app.db.session import SessionLocal
from app.models import Organization, Role, Tenant, User


def create_user(args: argparse.Namespace) -> None:
    username = args.username.strip().lower()
    display_name = args.display_name.strip()
    if not username or not display_name:
        raise SystemExit("Username and display name must not be empty.")

    password = getpass("Password (at least 12 characters): ")
    if len(password) < 12:
        raise SystemExit("Password must contain at least 12 characters.")
    if password != getpass("Repeat password: "):
        raise SystemExit("Passwords do not match.")

    with SessionLocal() as db:
        if db.scalar(select(User).where(User.username == username)) is not None:
            raise SystemExit("A user with this username already exists.")

        organization = db.scalar(
            select(Organization).where(Organization.name == "Maximum Operations")
        )
        if organization is None:
            organization = Organization(name="Maximum Operations")
            db.add(organization)
            db.flush()

        tenant_id = UUID(args.tenant_id) if args.tenant_id else None
        role = Role(args.role)
        if role == Role.TENANT:
            if tenant_id is None:
                raise SystemExit("Tenant users require --tenant-id.")
            tenant = db.scalar(
                select(Tenant).where(
                    Tenant.id == tenant_id,
                    Tenant.organization_id == organization.id,
                    Tenant.is_active.is_(True),
                )
            )
            if tenant is None:
                raise SystemExit("The selected tenant does not exist or is inactive.")
        elif tenant_id is not None:
            raise SystemExit("--tenant-id is only valid for tenant users.")

        user = User(
            organization_id=organization.id,
            tenant_id=tenant_id,
            username=username,
            display_name=display_name,
            password_hash=hash_password(password),
            role=role,
        )
        db.add(user)
        db.commit()
        print(f"Created {role.value} user {username} ({user.id}).")


def main() -> None:
    parser = argparse.ArgumentParser(description="Maximum Operations API administration")
    commands = parser.add_subparsers(dest="command", required=True)
    user_parser = commands.add_parser("create-user")
    user_parser.add_argument("--username", required=True)
    user_parser.add_argument("--display-name", required=True)
    user_parser.add_argument("--role", choices=[role.value for role in Role], required=True)
    user_parser.add_argument("--tenant-id")
    args = parser.parse_args()

    if args.command == "create-user":
        create_user(args)


if __name__ == "__main__":
    main()
