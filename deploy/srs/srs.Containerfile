# The SRS server: the Rust `srs` program, built from source at SRS_REF, alone in an empty image.
# Built by deploy/srs/setup.sh. Change SRS_REF to move to another srs version, then run setup again.
FROM docker.io/library/rust:1 AS build
ARG SRS_REF=80449a17512926f442d858e95a6a8faa3b631350
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=5 install -y --no-install-recommends musl-tools \
 && rm -rf /var/lib/apt/lists/* \
 && rustup target add x86_64-unknown-linux-musl
WORKDIR /src
RUN git init -q \
 && git fetch -q --depth 1 https://github.com/consoleillusion/srs "$SRS_REF" \
 && git checkout -q FETCH_HEAD
RUN CC_x86_64_unknown_linux_musl=musl-gcc cargo build --release -p srs-server --target x86_64-unknown-linux-musl \
 && mkdir -p /out/data /out/backups /out/tmp \
 && cp target/x86_64-unknown-linux-musl/release/srs /out/srs

FROM scratch
COPY --from=build --chown=10001:10001 /out/ /
ENV SRS_IN_CONTAINER=1 \
    TMPDIR=/tmp \
    DB_PATH=/data/srs.db \
    SRS_BACKUP_DIR=/backups \
    PORT=5734
USER 10001:10001
WORKDIR /project
VOLUME ["/data", "/backups"]
EXPOSE 5734
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["/srs", "health"]
ENTRYPOINT ["/srs"]
CMD ["serve"]
