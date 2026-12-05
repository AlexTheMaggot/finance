# Finance Starter

React, Vite, FastAPI, SQLAlchemy and SQLite.

## Local development

Create a Python 3.12 virtual environment and install the dependencies with `pip install -r backend/requirements.in`. Run `python -m uvicorn main:app` from `backend/`. In `frontend/`, run `npm ci` and `npm run dev`.

Finance uses one preconfigured account. Set `FINANCE_AUTH_USERNAME`, `FINANCE_AUTH_PASSWORD_HASH`, and `FINANCE_AUTH_JWT_SECRET` before starting the backend. Run these commands in the virtual environment to generate an Argon2id password hash and a signing key.

```sh
python -c 'from getpass import getpass; from pwdlib import PasswordHash; print(PasswordHash.recommended().hash(getpass("Finance password: ")))'
python -c 'from secrets import token_urlsafe; print(token_urlsafe(32))'
```

Use `FINANCE_AUTH_COOKIE_SECURE=0` for plain HTTP local development. The JWT is stored in an HttpOnly cookie, and signing out revokes the session. The starter PWA shell can load offline after a visit, while signing in and checking the session require a connection.

## Deployment

Pushes to `main` run the build and JWT smoke test in GitHub Actions. The workflow publishes the tested bundle and Linux Python wheels to the `finance-starter-deploy` prerelease. The server downloads the bundle, and the public `/api/health` endpoint lets the workflow confirm the deployed revision.

Production uses the `finance-auth` systemd credential from `/etc/finance-app/auth.json`. Keep that file root-only. It contains the `username`, `password_hash`, and `jwt_secret` fields. SQLite lives in `/var/lib/finance-app`, outside application release directories.
