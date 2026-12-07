from sqlalchemy import inspect, text

from app.core.config import settings
from app.core.phone import normalize_phone
from app.core.security import hash_password, verify_password
from app.db.base import Base
from app.db.session import engine
from app.models.feature_module import FeatureModule
from app.models.user import User
from app.db.session import SessionLocal
from app import models  # noqa: F401


DEFAULT_FEATURE_MODULES = [
    ("public_explore", "Explorer public", "Autorise la consultation publique des logements depuis la home et les listes.", "public"),
    ("interactive_map", "Carte interactive", "Active la carte, les clusters et la navigation geographique des biens.", "public"),
    ("favorites", "Favoris", "Permet aux locataires de sauvegarder des logements et retrouver leurs coups de coeur.", "tenant"),
    ("owner_dashboard", "Espace proprietaire", "Active le dashboard proprietaire, la gestion des biens et les statistiques.", "owner"),
    ("owner_kyc", "KYC proprietaire", "Active la revue manuelle des dossiers proprietaires par le super admin.", "owner"),
    ("lease_requests", "Demandes de bail", "Reserve la zone bail pour les prochains workflows de location.", "leasing"),
    ("visit_requests", "Demandes de visite", "Permet aux locataires de demander une visite et aux proprietaires de repondre.", "leasing"),
    ("listing_chat", "Chat des annonces", "Autorise les conversations locataire-proprietaire depuis chaque annonce.", "engagement"),
    ("notifications", "Notifications", "Diffuse les notifications de nouvelles annonces et alertes utilisateurs.", "engagement"),
    ("app_status_alerts", "Alertes statut app", "Affiche les alertes de connexion instable, hors ligne et nouveaux messages.", "engagement"),
    ("public_announcements", "Alertes publiques", "Diffuse les messages publics en carousel sur l'accueil.", "engagement"),
    ("listing_promos", "Promos annonces", "Affiche les reductions et offres visibles sur les images des logements.", "engagement"),
    ("login_guard", "Protection connexion", "Bloque un compte apres plusieurs essais de connexion rates.", "security"),
]


def _ensure_lease_request_v2_columns() -> None:
    inspector = inspect(engine)
    if "lease_requests" not in inspector.get_table_names():
        return

    existing_columns = {column["name"] for column in inspector.get_columns("lease_requests")}
    statements: list[str] = []

    if "owner_signature_data" not in existing_columns:
        statements.append(
            "ALTER TABLE lease_requests ADD COLUMN IF NOT EXISTS owner_signature_data TEXT"
        )
    if "owner_signed_at" not in existing_columns:
        statements.append(
            "ALTER TABLE lease_requests ADD COLUMN IF NOT EXISTS owner_signed_at TIMESTAMP WITH TIME ZONE"
        )

    if not statements:
        return

    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


def _ensure_feature_modules_table() -> None:
    inspector = inspect(engine)
    if "feature_modules" in inspector.get_table_names():
        return

    with engine.begin() as connection:
        connection.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS feature_modules (
                    key VARCHAR(100) PRIMARY KEY,
                    name VARCHAR(160) NOT NULL,
                    description TEXT NOT NULL,
                    category VARCHAR(80) NOT NULL DEFAULT 'general',
                    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                    config_value INTEGER,
                    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                )
                """
            )
        )


def _ensure_feature_module_config_column() -> None:
    inspector = inspect(engine)
    if "feature_modules" not in inspector.get_table_names():
        return

    existing_columns = {column["name"] for column in inspector.get_columns("feature_modules")}
    if "config_value" in existing_columns:
        return

    with engine.begin() as connection:
        connection.execute(
            text("ALTER TABLE feature_modules ADD COLUMN IF NOT EXISTS config_value INTEGER")
        )


def _ensure_login_guard_columns() -> None:
    inspector = inspect(engine)
    if "users" not in inspector.get_table_names():
        return

    existing_columns = {column["name"] for column in inspector.get_columns("users")}
    statements: list[str] = []

    if "failed_login_attempts" not in existing_columns:
        statements.append(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0"
        )
    if "is_login_locked" not in existing_columns:
        statements.append(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_login_locked BOOLEAN NOT NULL DEFAULT FALSE"
        )

    if not statements:
        return

    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


def _ensure_owner_profile_kyc_columns() -> None:
    inspector = inspect(engine)
    if "owner_profiles" not in inspector.get_table_names():
        return

    existing_columns = {column["name"] for column in inspector.get_columns("owner_profiles")}
    statements: list[str] = []

    if "identity_selfie_name" not in existing_columns:
        statements.append("ALTER TABLE owner_profiles ADD COLUMN IF NOT EXISTS identity_selfie_name VARCHAR(300)")
    if "verification_status" not in existing_columns:
        statements.append(
            "ALTER TABLE owner_profiles ADD COLUMN IF NOT EXISTS verification_status VARCHAR(30) NOT NULL DEFAULT 'draft'"
        )
    if "verification_notes" not in existing_columns:
        statements.append("ALTER TABLE owner_profiles ADD COLUMN IF NOT EXISTS verification_notes TEXT")
    if "reviewed_by" not in existing_columns:
        statements.append("ALTER TABLE owner_profiles ADD COLUMN IF NOT EXISTS reviewed_by UUID")
    if "reviewed_at" not in existing_columns:
        statements.append("ALTER TABLE owner_profiles ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE")

    if not statements:
        return

    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


def _ensure_property_payment_columns() -> None:
    inspector = inspect(engine)
    if "properties" not in inspector.get_table_names():
        return

    existing_columns = {column["name"] for column in inspector.get_columns("properties")}
    statements: list[str] = []

    if "deposit_months" not in existing_columns:
        statements.append("ALTER TABLE properties ADD COLUMN IF NOT EXISTS deposit_months INTEGER")
    if "advance_months" not in existing_columns:
        statements.append("ALTER TABLE properties ADD COLUMN IF NOT EXISTS advance_months INTEGER")

    if not statements:
        return

    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


def _seed_default_feature_modules() -> None:
    db = SessionLocal()
    try:
        existing_keys = {key for (key,) in db.query(FeatureModule.key).all()}
        touched = False
        for key, name, description, category in DEFAULT_FEATURE_MODULES:
            if key in existing_keys:
                continue
            db.add(
                FeatureModule(
                    key=key,
                    name=name,
                    description=description,
                    category=category,
                    is_enabled=True,
                    config_value=3 if key == "login_guard" else None,
                )
            )
            touched = True
        login_guard_module = db.query(FeatureModule).filter(FeatureModule.key == "login_guard").first()
        if login_guard_module and login_guard_module.config_value is None:
            login_guard_module.config_value = 3
            db.add(login_guard_module)
            touched = True
        if touched:
            db.commit()
    finally:
        db.close()


def _ensure_bootstrap_super_admin() -> None:
    candidate_emails = [
        settings.bootstrap_admin_email.lower(),
        "adminin@gmail.com",
        "adminzoro@gmail.com",
    ]
    bootstrap_phone = normalize_phone(settings.bootstrap_admin_phone)

    db = SessionLocal()
    try:
        admin_users = (
            db.query(User)
            .filter(User.email.in_(candidate_emails))
            .order_by(User.created_at.asc())
            .all()
        )

        if admin_users:
            changed = False
            for admin_user in admin_users:
                if admin_user.role != "admin":
                    admin_user.role = "admin"
                    changed = True
                if not admin_user.is_verified:
                    admin_user.is_verified = True
                    changed = True
                if not verify_password(settings.bootstrap_admin_password, admin_user.hashed_password):
                    admin_user.hashed_password = hash_password(settings.bootstrap_admin_password)
                    changed = True
                if admin_user.trust_badge != "full":
                    admin_user.trust_badge = "full"
                    changed = True
                if not admin_user.full_name:
                    admin_user.full_name = settings.bootstrap_admin_full_name
                    changed = True
                if bootstrap_phone and not admin_user.phone:
                    admin_user.phone = bootstrap_phone
                    changed = True
                db.add(admin_user)
            if changed:
                db.commit()
            return

        new_admin = User(
            email=settings.bootstrap_admin_email.lower(),
            phone=bootstrap_phone,
            full_name=settings.bootstrap_admin_full_name,
            hashed_password=hash_password(settings.bootstrap_admin_password),
            role="admin",
            is_verified=True,
            trust_badge="full",
        )
        db.add(new_admin)
        db.commit()
    finally:
        db.close()


def _replace_legacy_demo_photos() -> None:
    from app.db.seed_demo import LEGACY_DEMO_PHOTO_REPLACEMENTS

    if "property_photos" not in inspect(engine).get_table_names():
        return
    with engine.begin() as connection:
        for old_url, new_url in LEGACY_DEMO_PHOTO_REPLACEMENTS.items():
            connection.execute(
                text("UPDATE property_photos SET url = :new_url WHERE url = :old_url"),
                {"new_url": new_url, "old_url": old_url},
            )


def _ensure_visit_access_expiry_column() -> None:
    inspector = inspect(engine)
    if "visit_access_payments" not in inspector.get_table_names():
        return

    existing_columns = {column["name"] for column in inspector.get_columns("visit_access_payments")}
    if "expires_at" in existing_columns:
        return

    with engine.begin() as connection:
        connection.execute(
            text("ALTER TABLE visit_access_payments ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE")
        )
        # Tickets paid before expiry existed get the standard window from their payment date.
        connection.execute(
            text(
                "UPDATE visit_access_payments SET expires_at = paid_at + make_interval(days => :days) "
                "WHERE payment_status = 'succeeded' AND paid_at IS NOT NULL AND expires_at IS NULL"
            ),
            {"days": settings.wave_visit_access_days},
        )
        connection.execute(
            text("CREATE INDEX IF NOT EXISTS ix_visit_access_payments_expires_at ON visit_access_payments (expires_at)")
        )


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
    _ensure_feature_modules_table()
    _ensure_feature_module_config_column()
    _ensure_lease_request_v2_columns()
    _ensure_owner_profile_kyc_columns()
    _ensure_property_payment_columns()
    _ensure_login_guard_columns()
    _ensure_visit_access_expiry_column()
    _replace_legacy_demo_photos()
    _seed_default_feature_modules()
    _ensure_bootstrap_super_admin()
