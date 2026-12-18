# Phase 1 builds an isolated qualification image. Production admission stays off.
ARG GUEST_IMAGE=cove-native-guest:qualification
ARG NODE_IMAGE=cove-native-node:qualification
FROM ${GUEST_IMAGE} AS jdk
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk-headless && rm -rf /var/lib/apt/lists/*
ARG TARGETARCH
COPY Compile.java exec-gate.c build-java.sh /opt/cove/
RUN sh /opt/cove/build-java.sh "$TARGETARCH"
FROM ${NODE_IMAGE}
COPY --from=jdk /opt/cove/java /opt/cove/java
COPY --from=jdk /opt/cove/java.digest /opt/cove/java.digest
# Only this trial image runs Java in place of the standard qualification script.
COPY runtime /tmp/java-runtime
COPY source-files.js /tmp/source-files.js
RUN cp -R /tmp/java-runtime/. worker/node_modules/@cove/grading-runtime/dist/ \
 && cp /tmp/source-files.js worker/node_modules/@cove/shared/dist/content/source-files.js
COPY java-qualification.mjs /opt/cove/tools/kernel-qualification.mjs
