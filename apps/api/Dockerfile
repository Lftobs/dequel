FROM oven/bun:1

ARG BUILD_TIME=0
ARG DEQUL_POSTHOG_KEY=""

ENV DEQUL_POSTHOG_KEY=$DEQUL_POSTHOG_KEY

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    git-lfs \
    bash \
    unzip \
    tar \
    openssh-client \
    tini \
    && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://download.docker.com/linux/static/stable/x86_64/docker-27.5.1.tgz | tar -xz -C /usr/local/bin --strip-components=1 && \
    mkdir -p /usr/local/lib/docker/cli-plugins && \
    curl -fsSL "https://github.com/docker/compose/releases/download/v2.32.4/docker-compose-linux-x86_64" -o /usr/local/lib/docker/cli-plugins/docker-compose && \
    chmod +x /usr/local/lib/docker/cli-plugins/docker-compose && \
    curl -sSL https://railpack.com/install.sh | sh -s -- --bin-dir /usr/local/bin


WORKDIR /app
COPY package.json bun.lock* drizzle.config.ts* tsconfig.json ./
RUN bun install

COPY src ./src

RUN mkdir -p /app/data /app/workspace /caddy/routes

EXPOSE 3001

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bun", "src/index.ts"]
