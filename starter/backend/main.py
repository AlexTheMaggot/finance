import os
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

path = Path(os.environ.get("FINANCE_DB_PATH", "finance-starter.sqlite3"))
db = create_engine(URL.create("sqlite", database=str(path)), connect_args={"timeout": 5})

@asynccontextmanager
async def lifespan(_app):
    path.parent.mkdir(parents=True, exist_ok=True)
    with db.begin() as conn:
        conn.execute(text("CREATE TABLE IF NOT EXISTS app_metadata (id INTEGER PRIMARY KEY, schema_version INTEGER NOT NULL)"))
        conn.execute(text("INSERT OR IGNORE INTO app_metadata VALUES (1, 1)"))
    yield
    db.dispose()

app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

@app.get("/api/health")
def health():
    with db.connect() as conn:
        version = conn.execute(text("SELECT schema_version FROM app_metadata WHERE id = 1")).scalar_one()
    return {"status": "ok", "database": "sqlite", "schema_version": version, "revision": os.getenv("FINANCE_REVISION", "local")}
