FROM node:22-bookworm-slim AS node
FROM python:3.12-slim-bookworm AS basic
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN apt-get update \
    && apt-get install -y --no-install-recommends libstdc++6 \
    && rm -rf /var/lib/apt/lists/*
COPY job.py /opt/malik/job.py

FROM basic AS compilers
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc g++ golang-go rustc openjdk-17-jdk-headless sqlite3 r-base-core \
    && rm -rf /var/lib/apt/lists/*
