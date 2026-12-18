# Image des traitements de données (lancée à la demande ou par un planificateur).
FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim AS build
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-dev --no-install-project
COPY fleetsync_data ./fleetsync_data
RUN uv sync --locked --no-dev

FROM python:3.13-slim-bookworm
RUN useradd --create-home --uid 10001 fleetsync
WORKDIR /app
COPY --from=build --chown=fleetsync /app /app
COPY samples ./samples
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
USER fleetsync
ENTRYPOINT ["fleetsync-data"]
CMD ["--help"]
