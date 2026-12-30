# Local service qualification against a cached base image.
ARG GUEST_IMAGE=cove-native-guest:qualification
ARG NODE_IMAGE=cove-native-node:qualification
FROM ${GUEST_IMAGE} AS jdk
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk-headless && rm -rf /var/lib/apt/lists/*
ARG TARGETARCH
COPY Compile.java exec-gate.c confine.h build-java.sh /opt/cove/
RUN test -f /opt/cove/java.digest || sh /opt/cove/build-java.sh "$TARGETARCH"
FROM ${NODE_IMAGE}
COPY --from=jdk /opt/cove/java /opt/cove/java
COPY --from=jdk /opt/cove/java.digest /opt/cove/java.digest
# Only this trial image runs Java in place of the standard qualification script.
COPY runtime /tmp/java-runtime
COPY source-files.js /tmp/source-files.js
RUN cp -R /tmp/java-runtime/. worker/node_modules/@cove/grading-runtime/dist/ \
 && cp /tmp/source-files.js worker/node_modules/@cove/shared/dist/content/source-files.js
COPY manifest.mjs java-pilot.mjs deployment-contract.mjs /opt/cove/tools/
COPY native-grading.js worker/node_modules/@cove/shared/dist/native-grading.js
COPY java-qualification.mjs /opt/cove/tools/kernel-qualification.mjs
