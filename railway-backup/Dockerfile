FROM postgres:18-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends awscli ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY backup.sh /usr/local/bin/railway-postgres-backup
RUN chmod 0755 /usr/local/bin/railway-postgres-backup

ENTRYPOINT ["/usr/local/bin/railway-postgres-backup"]
