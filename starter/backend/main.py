import json
import os
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from secrets import token_urlsafe
from time import time
from typing import Annotated

import jwt
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi import Path as PathParameter
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pwdlib import PasswordHash
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

path = Path(os.environ.get("FINANCE_DB_PATH", "finance-starter.sqlite3"))
db = create_engine(URL.create("sqlite", database=str(path)), connect_args={"timeout": 5})

AUTH_HEADERS = {"Cache-Control": "no-store"}
JWT_ISSUER = "finance"
JWT_AUDIENCE = "finance-web"
SESSION_LIFETIME = 8 * 60 * 60
LOGIN_WINDOW = 60
LOGIN_LIMIT = 8
password_hash = PasswordHash.recommended()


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


class WalletDetails(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80, pattern=r"^[^\x00\r\n]+$")
    currency: str = Field(pattern=r"^[A-Za-z]{3}$")

    @field_validator("currency")
    @classmethod
    def uppercase_currency(cls, currency: str) -> str:
        return currency.upper()


class Wallet(WalletDetails):
    id: int


WalletId = Annotated[int, PathParameter(gt=0, le=2**63 - 1)]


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


@asynccontextmanager
async def lifespan(app):
    app.state.auth = load_auth_settings()
    path.parent.mkdir(parents=True, exist_ok=True)
    with db.begin() as conn:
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
        conn.execute(text("""
            INSERT INTO app_metadata (id, schema_version) VALUES (1, 3)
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
    if request.url.path == "/api/wallets" or request.url.path.startswith("/api/wallets/"):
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
def create_wallet(body: WalletDetails, response: Response, username: str = Depends(authenticated_user)):
    response.headers.update(AUTH_HEADERS)
    with db.begin() as conn:
        return conn.execute(text("""
            INSERT INTO wallets (owner, name, currency) VALUES (:owner, :name, :currency)
            RETURNING id, name, currency
        """), {**body.model_dump(), "owner": username}).mappings().one()


@app.put("/api/wallets/{wallet_id}", response_model=Wallet, dependencies=[Depends(require_browser_request)])
def update_wallet(
    wallet_id: WalletId, body: WalletDetails, response: Response, username: str = Depends(authenticated_user),
):
    response.headers.update(AUTH_HEADERS)
    with db.begin() as conn:
        result = conn.execute(text("""
            UPDATE wallets SET name = :name, currency = :currency
            WHERE id = :id AND owner = :owner
            RETURNING id, name, currency
        """), {**body.model_dump(), "id": wallet_id, "owner": username})
        wallet = result.mappings().one_or_none()
        if wallet is None:
            raise HTTPException(status_code=404, detail="Wallet not found", headers=AUTH_HEADERS)
        return wallet


@app.delete("/api/wallets/{wallet_id}", status_code=204, dependencies=[Depends(require_browser_request)])
def delete_wallet(wallet_id: WalletId, username: str = Depends(authenticated_user)):
    with db.begin() as conn:
        result = conn.execute(text("DELETE FROM wallets WHERE id = :id AND owner = :owner"), {
            "id": wallet_id, "owner": username,
        })
        if result.rowcount == 0:
            raise HTTPException(status_code=404, detail="Wallet not found", headers=AUTH_HEADERS)
    return Response(status_code=204, headers=AUTH_HEADERS)
