FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
COPY avr/ /opt/avr/
COPY compile.mjs avr-v1.json /opt/
ENV HOME=/tmp ARDUINO_DIRECTORIES_DATA=/tmp/data ARDUINO_DIRECTORIES_USER=/opt/avr/user ARDUINO_DIRECTORIES_DOWNLOADS=/tmp/downloads ARDUINO_BUILD_CACHE_PATH=/tmp/cache ARDUINO_UPDATER_ENABLE_NOTIFICATION=false
WORKDIR /tmp
RUN mkdir /opt/avr/precompiled && chown 65534:65534 /opt/avr/precompiled
USER 65534:65534
# Match the container's one CPU quota, including on large worker hosts.
ENV GOMAXPROCS=1
# Warm only the pinned core and libraries. Never bake student sketch outputs.
RUN node /opt/compile.mjs --prepare-core
ENTRYPOINT ["node","/opt/compile.mjs"]
