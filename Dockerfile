# One image for both deployed processes:
#   web app + API (Cloud Run service): the default CMD
#   voice worker (Cloud Run worker pool): command `python voice_agent.py start`

FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
# frontend/.env.local holds the public Firebase web config (VITE_ values are
# bundled into the page by design; never put secrets there).
RUN test -f .env.local || { echo "frontend/.env.local with VITE_FIREBASE_CONFIG is required"; exit 1; }
RUN npm run build

FROM python:3.14-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 LOG_FORMAT=json PORT=8080
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py ./
COPY --from=web /web/dist frontend/dist
RUN useradd --uid 10001 --no-create-home samepage
USER samepage
CMD ["sh", "-c", "exec uvicorn app:app --host 0.0.0.0 --port ${PORT} --no-access-log --timeout-graceful-shutdown 8"]
