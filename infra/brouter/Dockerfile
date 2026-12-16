# Self-hosted BRouter with Cycly profiles.
# Segments (routing graph, ~5x5 degree .rd5 tiles) are mounted at /data/segments4
# and refreshed weekly by scripts/update-segments.sh.
FROM eclipse-temurin:17-jre
ARG BROUTER_VERSION=1.7.7
RUN apt-get update && apt-get install -y --no-install-recommends curl unzip && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL -o /tmp/b.zip https://github.com/abrensch/brouter/releases/download/v${BROUTER_VERSION}/brouter-${BROUTER_VERSION}.zip \
 && unzip -q /tmp/b.zip -d /opt && mv /opt/brouter-${BROUTER_VERSION} /opt/brouter && rm /tmp/b.zip \
 && mkdir -p /data/segments4 /data/customprofiles
COPY profiles/*.brf /opt/brouter/profiles2/
WORKDIR /opt/brouter
EXPOSE 17777
# RouteServer <segmentdir> <profiledir> <customprofiledir> <port> <maxthreads> [bindaddress]
CMD java -Xmx2g -Xms256m -Xss16m -DmaxRunningTime=300 -cp "$(ls brouter-*-all.jar)" \
    btools.server.RouteServer /data/segments4 /opt/brouter/profiles2 /data/customprofiles 17777 8 0.0.0.0
