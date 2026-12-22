# Production dependencies, the same for every architecture. All are plain JavaScript except
# sodium-native (from @fastify/secure-session), which has finished builds for many systems. The
# -musl ones are for Alpine on amd64 and arm64. The others are deleted.
FROM --platform=$BUILDPLATFORM alpine:3.25 AS deps
RUN apk add --no-cache nodejs npm
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
 && find node_modules -path '*/prebuilds/*' -prune ! -name '*-musl' -exec rm -rf {} +

FROM alpine:3.25 AS image

LABEL org.opencontainers.image.title="Sambadrome" \
      org.opencontainers.image.description="Samba with a small web UI for managing SMB shares and users" \
      org.opencontainers.image.source="https://github.com/hendrikwhansen/sambadrome" \
      org.opencontainers.image.licenses="MIT"

# The Avahi package announces SSH and SFTP, which the image does not have.
# s6-overlay comes from Alpine's package. It has no /command/execlineb, so s6 scripts use #!/bin/sh.
# "apk add" leaves installed packages as they are, so those of the base image are upgraded first:
# Alpine's security fixes for them are in the repository before they are in the base image.
RUN apk upgrade --no-cache \
 && apk add --no-cache samba-server samba-common-tools nodejs s6-overlay tzdata wsdd avahi \
 && rm /etc/avahi/services/ssh.service /etc/avahi/services/sftp-ssh.service

# webui runs the Node.js code. smbusers holds the Linux accounts that smbctl creates for SMB users.
RUN addgroup -g 64000 webui \
 && adduser -D -H -h /nonexistent -s /sbin/nologin -g "Sambadrome" -u 64000 -G webui webui \
 && addgroup -g 64001 smbusers

COPY --from=deps /app/node_modules /app/node_modules
COPY package.json /app/
COPY src/ /app/src/
COPY public/ /app/public/
COPY rootfs/ /
# No program may give its caller the rights of its owner or group. (s6-overlay-suexec and
# unix_chkpwd have such a bit. Both work without it, because they are only used by root.)
RUN chmod -R a=rX,u+w /app \
 && chmod 0644 /etc/samba/smb.conf \
      /etc/avahi/services/smb.service \
      /etc/s6-overlay/s6-rc.d/*/type \
      /etc/s6-overlay/s6-rc.d/init-samba/up \
      /etc/s6-overlay/s6-rc.d/*/dependencies.d/* \
      /etc/s6-overlay/s6-rc.d/smbctl/notification-fd \
      /etc/sambadrome/smbctl-access/uid/64000/allow \
      /etc/s6-overlay/discovery/*/type \
      /etc/s6-overlay/discovery/*/dependencies.d/init-samba \
      /etc/s6-overlay/user-bundles.d/user/contents.d/* \
 && chmod 0755 /etc/s6-overlay/s6-rc.d/*/run \
      /etc/s6-overlay/discovery/*/run \
      /etc/s6-overlay/scripts/init-samba \
      /etc/s6-overlay/scripts/stage2-hook \
      /usr/local/bin/smbctl \
      /usr/local/bin/sambadrome \
      /usr/local/bin/reset-admin \
      /usr/local/bin/healthcheck \
 && find / -xdev -perm /6000 -type f -exec chmod a-s {} +

# Stop the container if a service or init step fails to start.
ENV S6_BEHAVIOUR_IF_STAGE2_FAILS=2
# How long s6-overlay waits after the services have stopped, in milliseconds. The default of 3000
# takes longer than some Docker installations give a container to stop.
ENV S6_KILL_GRACETIME=1000
# Adds the services for network discovery when DISCOVERY is on.
ENV S6_STAGE2_HOOK=/etc/s6-overlay/scripts/stage2-hook

EXPOSE 445 8080
# Docker only shows the result. It does not restart an unhealthy container.
HEALTHCHECK --interval=30s --timeout=15s --start-period=60s --retries=3 CMD ["/usr/local/bin/healthcheck"]
ENTRYPOINT ["/init"]
