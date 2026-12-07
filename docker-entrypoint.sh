#!/bin/sh
# Container entrypoint: make the mounted data paths writable for the non-root
# runtime user (Render mounts persistent disks owned by root), then drop
# privileges before starting the server.
set -e

for dir in /data /app/server/data /app/server/storage; do
  mkdir -p "$dir"
  chown -R node:node "$dir"
done

exec su-exec node "$@"
