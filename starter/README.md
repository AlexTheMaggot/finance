# Finance Starter

React, Vite, FastAPI, SQLAlchemy and SQLite. Legacy Django remains in finance/.

Run the backend on Python 3.12: create a virtual environment, install -r backend/requirements.in, then run python -m uvicorn main:app from backend/. For the UI, use npm ci and npm run dev from frontend/. The public application is a starter with a read-only health endpoint. Do not enter real financial data before authentication is implemented.

Deployment: pushes to main trigger GitHub Actions. After testing, the workflow publishes the starter build (and its Linux Python wheels) to the finance-starter-deploy prerelease. The server polls GitHub, deploys the verified bundle, and reports the revision at /api/health. SQLite lives in /var/lib/finance-app, outside application release directories.
