# Build from the root of the repository: docker build -f server/Dockerfile -t yfokon-server .

FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /app
RUN npm install --global pnpm@12
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY index.html tsconfig.json tsconfig.node.json vite.config.ts ./
COPY public public
COPY scripts scripts
COPY src src
RUN pnpm build:web

FROM rust:1-alpine AS server
RUN apk add --no-cache build-base tzdata
WORKDIR /app/server
COPY server/Cargo.toml server/Cargo.lock ./
# Dependencies first: they are only built again when they change
RUN mkdir src && echo 'fn main() {}' > src/main.rs && touch src/lib.rs \
  && cargo build --release --locked && rm -r src
COPY server/src src
COPY --from=web /app/dist-web ../dist-web
RUN touch src/main.rs src/lib.rs && cargo build --release --locked \
  && mkdir /data

# The program alone, for machines without Docker: --target binary --output type=local,dest=out
FROM scratch AS binary
COPY --from=server /app/server/target/release/yfokon-server /yfokon-server

FROM scratch
COPY --from=server /app/server/target/release/yfokon-server /yfokon-server
COPY --from=server --chown=1000:1000 /data /data
# For TZ
COPY --from=server /usr/share/zoneinfo /usr/share/zoneinfo
USER 1000:1000
ENV DATA_DIR=/data LISTEN=0.0.0.0:8080
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/yfokon-server"]
