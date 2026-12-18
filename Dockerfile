FROM alpine:3.25

LABEL org.opencontainers.image.title="posh-samba" \
      org.opencontainers.image.description="Samba with a small web UI for managing SMB shares and users" \
      org.opencontainers.image.source="https://github.com/hendrikwhansen/posh-samba" \
      org.opencontainers.image.licenses="MIT"

# s6-overlay comes from Alpine's package. It has no /command/execlineb, so s6 scripts use #!/bin/sh.
RUN apk add --no-cache samba-server samba-common-tools nodejs s6-overlay tzdata

COPY rootfs/ /
RUN chmod 0644 /etc/samba/smb.conf \
      /etc/s6-overlay/s6-rc.d/smbd/type \
      /etc/s6-overlay/user-bundles.d/user/contents.d/smbd \
 && chmod 0755 /etc/s6-overlay/s6-rc.d/smbd/run

# Stop the container if a service or init step fails to start.
ENV S6_BEHAVIOUR_IF_STAGE2_FAILS=2

EXPOSE 445
ENTRYPOINT ["/init"]
