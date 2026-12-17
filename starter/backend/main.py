import json
import os
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
from pathlib import Path
from secrets import token_urlsafe
from sqlite3 import SQLITE_CONSTRAINT_FOREIGNKEY
from time import time
from typing import Annotated
from unicodedata import normalize

import jwt
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi import Path as PathParameter
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pwdlib import PasswordHash
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import IntegrityError

path = Path(os.environ.get("FINANCE_DB_PATH", "finance-starter.sqlite3"))
db = create_engine(URL.create("sqlite", database=str(path)), connect_args={"timeout": 5})

AUTH_HEADERS = {"Cache-Control": "no-store"}
JWT_ISSUER = "finance"
JWT_AUDIENCE = "finance-web"
SESSION_LIFETIME = 8 * 60 * 60
LOGIN_WINDOW = 60
LOGIN_LIMIT = 8
CURRENCY_CODE_PATTERN = r"^[A-Za-z]{3}$"
password_hash = PasswordHash.recommended()


@event.listens_for(db, "connect")
def enable_foreign_keys(connection, _):
    connection.execute("PRAGMA foreign_keys = ON")


@dataclass(frozen=True)
class AuthSettings:
    username: str
    password_hash: str
    jwt_secret: str
    secure: bool

    @property
    def cookie_name(self):
        return "__Host-finance-session" if self.secure else "finance-session"


class LoginBody(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=256)


class NamedDetails(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80, pattern=r"^[^\x00\r\n]+$")

    @property
    def name_key(self):
        # SQLite's built-in NOCASE collation only handles ASCII.
        return normalize("NFC", self.name.casefold())


class CatalogEntry(NamedDetails):
    id: int


class ExpenseItemDetails(NamedDetails):
    model_config = ConfigDict(extra="forbid")

    category_id: int = Field(strict=True, gt=0, le=2**63 - 1)


class ExpenseItem(ExpenseItemDetails):
    id: int
    category_name: str


class WalletDetails(NamedDetails):
    currency: str = Field(pattern=CURRENCY_CODE_PATTERN)

    @field_validator("currency")
    @classmethod
    def uppercase_currency(cls, currency: str) -> str:
        return currency.upper()


class Wallet(WalletDetails):
    id: int


class WalletRequest(WalletDetails):
    currency_id: int | None = Field(default=None, gt=0, le=2**63 - 1)


class CurrencyDetails(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    code: str = Field(pattern=CURRENCY_CODE_PATTERN)
    name: str = Field(default="", max_length=80, pattern=r"^[^\x00\r\n]*$")

    @field_validator("code")
    @classmethod
    def uppercase_code(cls, code: str) -> str:
        return code.upper()


class Currency(CurrencyDetails):
    id: int


ResourceId = Annotated[int, PathParameter(gt=0, le=2**63 - 1)]


def load_auth_settings():
    directory = os.environ.get("CREDENTIALS_DIRECTORY")
    credential = Path(directory) / "finance-auth" if directory else None
    if credential and credential.is_file():
        values = json.loads(credential.read_text(encoding="utf-8"))
        settings = AuthSettings(values["username"], values["password_hash"], values["jwt_secret"], True)
    else:
        settings = AuthSettings(
            os.environ.get("FINANCE_AUTH_USERNAME", ""),
            os.environ.get("FINANCE_AUTH_PASSWORD_HASH", ""),
            os.environ.get("FINANCE_AUTH_JWT_SECRET", ""),
            os.environ.get("FINANCE_AUTH_COOKIE_SECURE") != "0",
        )
        if not any((settings.username, settings.password_hash, settings.jwt_secret)):
            return None

    if (
        not 1 <= len(settings.username) <= 128
        or not settings.password_hash.startswith("$argon2id$")
        or len(settings.jwt_secret.encode()) < 32
    ):
        raise RuntimeError("Finance authentication configuration is invalid")
    try:
        password_hash.verify("configuration check", settings.password_hash)
    except Exception:
        raise RuntimeError("Finance authentication password hash is invalid") from None
    return settings


@contextmanager
def catalog_transaction():
    # Lock before reading related records so they cannot change during a write.
    with db.begin() as conn:
        conn.exec_driver_sql("BEGIN IMMEDIATE")
        yield conn


@asynccontextmanager
async def lifespan(app):
    app.state.auth = load_auth_settings()
    path.parent.mkdir(parents=True, exist_ok=True)
    with catalog_transaction() as conn:
        conn.execute(text("CREATE TABLE IF NOT EXISTS app_metadata (id INTEGER PRIMARY KEY, schema_version INTEGER NOT NULL)"))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_id TEXT PRIMARY KEY,
                expires_at INTEGER NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS auth_login_attempts (
                client TEXT PRIMARY KEY,
                expires_at INTEGER NOT NULL,
                attempts INTEGER NOT NULL
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS wallets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
                currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]')
            )
        """))
        conn.execute(text("CREATE INDEX IF NOT EXISTS wallets_owner_id ON wallets (owner, id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS wallets_owner_currency ON wallets (owner, currency)"))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS currencies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                code TEXT NOT NULL CHECK (code GLOB '[A-Z][A-Z][A-Z]'),
                name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 80),
                UNIQUE (owner, code)
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS catalog_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('expense-categories', 'income-sources')),
                name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
                name_key TEXT NOT NULL,
                UNIQUE (owner, kind, name_key)
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS expense_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category_id INTEGER NOT NULL REFERENCES catalog_entries(id),
                kind TEXT NOT NULL CHECK (kind IN ('products', 'services')),
                name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
                name_key TEXT NOT NULL,
                UNIQUE (category_id, kind, name_key)
            )
        """))
        version = conn.execute(text("SELECT schema_version FROM app_metadata WHERE id = 1")).scalar_one_or_none()
        if version is None or version < 4:
            conn.execute(text("""
                INSERT INTO currencies (owner, code)
                SELECT owner, currency FROM wallets GROUP BY owner, currency ORDER BY min(id)
                ON CONFLICT (owner, code) DO NOTHING
            """))
        conn.execute(text("""
            INSERT INTO app_metadata (id, schema_version) VALUES (1, 6)
            ON CONFLICT(id) DO UPDATE SET schema_version = max(schema_version, excluded.schema_version)
        """))
    try:
        yield
    finally:
        db.dispose()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/api/health")
def health():
    with db.connect() as conn:
        version = conn.execute(text("SELECT schema_version FROM app_metadata WHERE id = 1")).scalar_one()
    return {"status": "ok", "database": "sqlite", "schema_version": version, "revision": os.getenv("FINANCE_REVISION", "local")}


def auth_error(status, message, **headers):
    return HTTPException(status, message, headers={**AUTH_HEADERS, **headers})


@app.exception_handler(RequestValidationError)
async def validation_error(request, error):
    if request.url.path == "/api/auth/login":
        return JSONResponse({"detail": "Invalid login request"}, status_code=422, headers=AUTH_HEADERS)
    response = await request_validation_exception_handler(request, error)
    response.headers.update(AUTH_HEADERS)
    return response


def require_browser_request(request: Request):
    # Cross-origin browser requests need CORS permission to include this header.
    if request.headers.get("X-Finance-Request") != "1":
        raise auth_error(403, "Invalid request")


def limit_login_attempts(client):
    now = int(time())
    expires_at = (now // LOGIN_WINDOW + 1) * LOGIN_WINDOW
    with db.begin() as conn:
        conn.execute(text("DELETE FROM auth_login_attempts WHERE expires_at <= :now"), {"now": now})
        result = conn.execute(text("""
            INSERT INTO auth_login_attempts (client, expires_at, attempts) VALUES (:client, :expires_at, 1)
            ON CONFLICT(client) DO UPDATE SET attempts = attempts + 1 WHERE attempts < :limit
        """), {"client": client, "expires_at": expires_at, "limit": LOGIN_LIMIT})
        if result.rowcount == 0:
            raise auth_error(429, "Too many login attempts", **{"Retry-After": str(expires_at - now)})


def token_id_from_cookie(request, settings):
    token = request.cookies.get(settings.cookie_name)
    if not token:
        return None
    try:
        claims = jwt.decode(
            token, settings.jwt_secret, algorithms=["HS256"], issuer=JWT_ISSUER,
            audience=JWT_AUDIENCE, options={"require": ["sub", "jti", "iat", "exp"]},
        )
    except jwt.InvalidTokenError:
        return None
    return claims["jti"] if claims["sub"] == settings.username else None


def authenticated_user(request: Request):
    settings = request.app.state.auth
    token_id = token_id_from_cookie(request, settings) if settings else None
    if token_id is None:
        raise auth_error(401, "Authentication required")

    with db.connect() as conn:
        session = conn.execute(text("""
            SELECT token_id FROM auth_sessions WHERE token_id = :token_id AND expires_at > :now
        """), {"token_id": token_id, "now": int(time())}).first()
    if session is None:
        raise auth_error(401, "Authentication required")
    return settings.username


@app.post("/api/auth/login", dependencies=[Depends(require_browser_request)])
def login(body: LoginBody, request: Request, response: Response):
    settings = request.app.state.auth
    if settings is None:
        raise auth_error(503, "Authentication is not configured")

    limit_login_attempts(request.client.host if request.client else "unknown")
    valid_password = password_hash.verify(body.password, settings.password_hash)
    if not valid_password or body.username != settings.username:
        raise auth_error(401, "Invalid username or password")

    now = int(time())
    expires_at = now + SESSION_LIFETIME
    token_id = token_urlsafe(24)
    token = jwt.encode({
        "sub": settings.username, "jti": token_id, "iat": now, "exp": expires_at,
        "iss": JWT_ISSUER, "aud": JWT_AUDIENCE,
    }, settings.jwt_secret, algorithm="HS256")
    with db.begin() as conn:
        conn.execute(text("DELETE FROM auth_sessions WHERE expires_at <= :now"), {"now": now})
        conn.execute(text("""
            INSERT INTO auth_sessions (token_id, expires_at) VALUES (:token_id, :expires_at)
        """), {"token_id": token_id, "expires_at": expires_at})

    response.headers.update(AUTH_HEADERS)
    response.set_cookie(
        settings.cookie_name, token, max_age=SESSION_LIFETIME, path="/",
        secure=settings.secure, httponly=True, samesite="strict",
    )
    return {"username": settings.username}


@app.get("/api/auth/session")
def session(response: Response, username: str = Depends(authenticated_user)):
    response.headers.update(AUTH_HEADERS)
    return {"username": username}


@app.post("/api/auth/logout", status_code=204, dependencies=[Depends(require_browser_request)])
def logout(request: Request):
    response = Response(status_code=204, headers=AUTH_HEADERS)
    settings = request.app.state.auth
    if settings is None:
        return response

    token_id = token_id_from_cookie(request, settings)
    if token_id is not None:
        with db.begin() as conn:
            conn.execute(text("DELETE FROM auth_sessions WHERE token_id = :token_id"), {"token_id": token_id})
    response.delete_cookie(settings.cookie_name, path="/", secure=settings.secure, httponly=True, samesite="strict")
    return response


def ensure_wallet_currency(conn, body: WalletRequest, owner: str):
    params = {"owner": owner, "code": body.currency}
    if "currency_id" in body.model_fields_set:
        matches = conn.execute(text("""
            SELECT 1 FROM currencies WHERE owner = :owner AND code = :code AND id = :id
        """), {**params, "id": body.currency_id}).scalar_one_or_none()
        if matches is None:
            raise auth_error(409, "Selected currency is no longer available")
        return

    conn.execute(text("""
        INSERT INTO currencies (owner, code)
        SELECT :owner, :code WHERE NOT EXISTS (
            SELECT 1 FROM currencies WHERE owner = :owner AND code = :code
        )
    """), params)


@app.get("/api/wallets", response_model=list[Wallet])
def list_wallets(response: Response, username: str = Depends(authenticated_user)):
    response.headers.update(AUTH_HEADERS)
    with db.connect() as conn:
        return conn.execute(text("""
            SELECT id, name, currency FROM wallets WHERE owner = :owner ORDER BY id
        """), {"owner": username}).mappings().all()


@app.post(
    "/api/wallets", response_model=Wallet, status_code=201,
    dependencies=[Depends(require_browser_request)],
)
def create_wallet(body: WalletRequest, response: Response, username: str = Depends(authenticated_user)):
    response.headers.update(AUTH_HEADERS)
    with db.begin() as conn:
        wallet = conn.execute(text("""
            INSERT INTO wallets (owner, name, currency) VALUES (:owner, :name, :currency)
            RETURNING id, name, currency
        """), {"name": body.name, "currency": body.currency, "owner": username}).mappings().one()
        ensure_wallet_currency(conn, body, username)
        return wallet


@app.put("/api/wallets/{wallet_id}", response_model=Wallet, dependencies=[Depends(require_browser_request)])
def update_wallet(
    wallet_id: ResourceId, body: WalletRequest, response: Response, username: str = Depends(authenticated_user),
):
    response.headers.update(AUTH_HEADERS)
    with db.begin() as conn:
        result = conn.execute(text("""
            UPDATE wallets SET name = :name, currency = :currency
            WHERE id = :id AND owner = :owner
            RETURNING id, name, currency
        """), {"name": body.name, "currency": body.currency, "id": wallet_id, "owner": username})
        wallet = result.mappings().one_or_none()
        if wallet is None:
            raise HTTPException(status_code=404, detail="Wallet not found", headers=AUTH_HEADERS)
        ensure_wallet_currency(conn, body, username)
        return wallet


@app.delete("/api/wallets/{wallet_id}", status_code=204, dependencies=[Depends(require_browser_request)])
def delete_wallet(wallet_id: ResourceId, username: str = Depends(authenticated_user)):
    with db.begin() as conn:
        result = conn.execute(text("DELETE FROM wallets WHERE id = :id AND owner = :owner"), {
            "id": wallet_id, "owner": username,
        })
        if result.rowcount == 0:
            raise HTTPException(status_code=404, detail="Wallet not found", headers=AUTH_HEADERS)
    return Response(status_code=204, headers=AUTH_HEADERS)


@app.get("/api/currencies", response_model=list[Currency])
def list_currencies(response: Response, username: str = Depends(authenticated_user)):
    response.headers.update(AUTH_HEADERS)
    with db.connect() as conn:
        return conn.execute(text("""
            SELECT id, code, name FROM currencies WHERE owner = :owner ORDER BY id
        """), {"owner": username}).mappings().all()


@app.post(
    "/api/currencies", response_model=Currency, status_code=201,
    dependencies=[Depends(require_browser_request)],
)
def create_currency(body: CurrencyDetails, response: Response, username: str = Depends(authenticated_user)):
    response.headers.update(AUTH_HEADERS)
    with db.begin() as conn:
        currency = conn.execute(text("""
            INSERT INTO currencies (owner, code, name) VALUES (:owner, :code, :name)
            ON CONFLICT (owner, code) DO NOTHING
            RETURNING id, code, name
        """), {**body.model_dump(), "owner": username}).mappings().one_or_none()
        if currency is None:
            raise auth_error(409, "Currency code already exists")
        return currency


def find_currency_code(conn, params):
    code = conn.execute(text("""
        SELECT code FROM currencies WHERE id = :id AND owner = :owner
    """), params).scalar_one_or_none()
    if code is None:
        raise auth_error(404, "Currency not found")
    return code


@app.put("/api/currencies/{currency_id}", response_model=Currency, dependencies=[Depends(require_browser_request)])
def update_currency(
    currency_id: ResourceId, body: CurrencyDetails, response: Response, username: str = Depends(authenticated_user),
):
    response.headers.update(AUTH_HEADERS)
    params = {**body.model_dump(), "id": currency_id, "owner": username}
    with catalog_transaction() as conn:
        old_code = find_currency_code(conn, params)
        currency = conn.execute(text("""
            UPDATE OR IGNORE currencies SET code = :code, name = :name
            WHERE id = :id AND owner = :owner
            RETURNING id, code, name
        """), params).mappings().one_or_none()
        if currency is None:
            raise auth_error(409, "Currency code already exists")
        if old_code != body.code:
            conn.execute(text("""
                UPDATE wallets SET currency = :code WHERE owner = :owner AND currency = :old_code
            """), {**params, "old_code": old_code})
        return currency


@app.delete("/api/currencies/{currency_id}", status_code=204, dependencies=[Depends(require_browser_request)])
def delete_currency(currency_id: ResourceId, username: str = Depends(authenticated_user)):
    params = {"id": currency_id, "owner": username}
    with catalog_transaction() as conn:
        code = find_currency_code(conn, params)
        in_use = conn.execute(text("""
            SELECT 1 FROM wallets WHERE owner = :owner AND currency = :code LIMIT 1
        """), {**params, "code": code}).scalar_one_or_none()
        if in_use is not None:
            raise auth_error(409, "Currency is in use")
        conn.execute(text("DELETE FROM currencies WHERE id = :id AND owner = :owner"), params)
    return Response(status_code=204, headers=AUTH_HEADERS)


def register_catalog(kind: str):
    collection = f"/api/{kind}"
    item = collection + "/{entry_id}"

    def entry_params(owner, body):
        return {"owner": owner, "kind": kind, "name": body.name, "name_key": body.name_key}

    @app.get(collection, response_model=list[CatalogEntry])
    def list_entries(response: Response, username: str = Depends(authenticated_user)):
        response.headers.update(AUTH_HEADERS)
        with db.connect() as conn:
            return conn.execute(text("""
                SELECT id, name FROM catalog_entries WHERE owner = :owner AND kind = :kind ORDER BY id
            """), {"owner": username, "kind": kind}).mappings().all()

    @app.post(collection, response_model=CatalogEntry, status_code=201, dependencies=[Depends(require_browser_request)])
    def create_entry(body: NamedDetails, response: Response, username: str = Depends(authenticated_user)):
        response.headers.update(AUTH_HEADERS)
        with db.begin() as conn:
            entry = conn.execute(text("""
                INSERT INTO catalog_entries (owner, kind, name, name_key)
                VALUES (:owner, :kind, :name, :name_key)
                ON CONFLICT (owner, kind, name_key) DO NOTHING
                RETURNING id, name
            """), entry_params(username, body)).mappings().one_or_none()
            if entry is None:
                raise auth_error(409, "Name already exists")
            return entry

    @app.put(item, response_model=CatalogEntry, dependencies=[Depends(require_browser_request)])
    def update_entry(
        entry_id: ResourceId, body: NamedDetails, response: Response, username: str = Depends(authenticated_user),
    ):
        response.headers.update(AUTH_HEADERS)
        params = {**entry_params(username, body), "id": entry_id}
        with db.begin() as conn:
            entry = conn.execute(text("""
                UPDATE OR IGNORE catalog_entries SET name = :name, name_key = :name_key
                WHERE id = :id AND owner = :owner AND kind = :kind
                RETURNING id, name
            """), params).mappings().one_or_none()
            if entry is None:
                exists = conn.execute(text("""
                    SELECT 1 FROM catalog_entries WHERE id = :id AND owner = :owner AND kind = :kind
                """), params).scalar_one_or_none()
                if exists is None:
                    raise auth_error(404, "Entry not found")
                raise auth_error(409, "Name already exists")
            return entry

    @app.delete(item, status_code=204, dependencies=[Depends(require_browser_request)])
    def delete_entry(entry_id: ResourceId, username: str = Depends(authenticated_user)):
        try:
            with db.begin() as conn:
                result = conn.execute(text("""
                    DELETE FROM catalog_entries WHERE id = :id AND owner = :owner AND kind = :kind
                """), {"id": entry_id, "owner": username, "kind": kind})
                if result.rowcount == 0:
                    raise auth_error(404, "Entry not found")
        except IntegrityError as error:
            if error.orig.sqlite_errorcode == SQLITE_CONSTRAINT_FOREIGNKEY:
                raise auth_error(409, "Category in use") from error
            raise
        return Response(status_code=204, headers=AUTH_HEADERS)


def register_expense_items(kind: str):
    collection = f"/api/{kind}"
    item = collection + "/{item_id}"

    @app.get(collection, response_model=list[ExpenseItem])
    def list_items(response: Response, username: str = Depends(authenticated_user)):
        response.headers.update(AUTH_HEADERS)
        with db.connect() as conn:
            return conn.execute(text("""
                SELECT i.id, i.name, i.category_id, c.name AS category_name
                FROM expense_items i JOIN catalog_entries c ON c.id = i.category_id
                WHERE c.owner = :owner AND c.kind = 'expense-categories' AND i.kind = :kind
                ORDER BY i.id
            """), {"owner": username, "kind": kind}).mappings().all()

    def save_item(username, body, item_id=None):
        params = {**body.model_dump(), "name_key": body.name_key, "kind": kind, "owner": username, "id": item_id}
        with catalog_transaction() as conn:
            if item_id is not None:
                existing = conn.execute(text("""
                    SELECT 1 FROM expense_items i JOIN catalog_entries c ON c.id = i.category_id
                    WHERE i.id = :id AND i.kind = :kind AND c.owner = :owner AND c.kind = 'expense-categories'
                """), params).scalar_one_or_none()
                if existing is None:
                    raise auth_error(404, "Item not found")
            category = conn.execute(text("""
                SELECT name FROM catalog_entries
                WHERE id = :category_id AND owner = :owner AND kind = 'expense-categories'
            """), params).scalar_one_or_none()
            if category is None:
                raise auth_error(409, "Category unavailable")

            if item_id is None:
                saved_id = conn.execute(text("""
                    INSERT INTO expense_items (kind, category_id, name, name_key)
                    VALUES (:kind, :category_id, :name, :name_key)
                    ON CONFLICT (category_id, kind, name_key) DO NOTHING RETURNING id
                """), params).scalar_one_or_none()
            else:
                saved_id = conn.execute(text("""
                    UPDATE OR IGNORE expense_items
                    SET category_id = :category_id, name = :name, name_key = :name_key
                    WHERE id = :id AND kind = :kind RETURNING id
                """), params).scalar_one_or_none()
            if saved_id is None:
                raise auth_error(409, "Name already exists")
            return {**body.model_dump(), "id": saved_id, "category_name": category}

    @app.post(collection, response_model=ExpenseItem, status_code=201, dependencies=[Depends(require_browser_request)])
    def create_item(body: ExpenseItemDetails, response: Response, username: str = Depends(authenticated_user)):
        response.headers.update(AUTH_HEADERS)
        return save_item(username, body)

    @app.put(item, response_model=ExpenseItem, dependencies=[Depends(require_browser_request)])
    def update_item(
        item_id: ResourceId, body: ExpenseItemDetails, response: Response, username: str = Depends(authenticated_user),
    ):
        response.headers.update(AUTH_HEADERS)
        return save_item(username, body, item_id)

    @app.delete(item, status_code=204, dependencies=[Depends(require_browser_request)])
    def delete_item(item_id: ResourceId, username: str = Depends(authenticated_user)):
        with db.begin() as conn:
            result = conn.execute(text("""
                DELETE FROM expense_items WHERE id = :id AND kind = :kind AND category_id IN (
                    SELECT id FROM catalog_entries WHERE owner = :owner AND kind = 'expense-categories'
                )
            """), {"id": item_id, "owner": username, "kind": kind})
            if result.rowcount == 0:
                raise auth_error(404, "Item not found")
        return Response(status_code=204, headers=AUTH_HEADERS)


register_catalog("expense-categories")
register_catalog("income-sources")
register_expense_items("products")
register_expense_items("services")
