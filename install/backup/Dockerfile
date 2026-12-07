# The nightly backup of the harness data volume (backup.sh), kept out of the
# harness image so it carries no agent and no model key.
FROM alpine:3.22
RUN apk add --no-cache restic ca-certificates tzdata
COPY backup.sh /usr/local/bin/backup
RUN chmod +x /usr/local/bin/backup
ENTRYPOINT ["/usr/local/bin/backup"]
