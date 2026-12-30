# Multi-stage Dockerfile for VoltOS Core C++17 Daemon
FROM ubuntu:24.04 AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    cmake \
    libssl-dev \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
COPY core-cpp/ /src/core-cpp/
COPY config/ /src/config/

RUN cmake -S /src/core-cpp -B /src/core-cpp/build -DCMAKE_BUILD_TYPE=Release \
    && cmake --build /src/core-cpp/build -j"$(nproc)" \
    && ctest --test-dir /src/core-cpp/build --output-on-failure

FROM ubuntu:24.04 AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    libssl3 \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /src/core-cpp/build/voltos_core /usr/local/bin/voltos_core
COPY config/ /app/config/

EXPOSE 8080/tcp
EXPOSE 9555/udp

ENTRYPOINT ["/usr/local/bin/voltos_core"]
CMD ["--port", "8080", "--can-iface", "vcan0", "--softcan-port", "9555", "--config-dir", "/app/config"]
