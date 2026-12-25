# syntax=docker/dockerfile:1

# Pinned by digest so a rebuild later gives the same system. Refresh with:
#   docker buildx imagetools inspect debian:trixie-slim
ARG DEBIAN_IMAGE=debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

FROM ${DEBIAN_IMAGE} AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git python3-venv
COPY requirements.txt /
RUN python3 -m venv /opt/anki && /opt/anki/bin/pip install --no-cache-dir -r /requirements.txt
# Checked by commit, because a tag can be moved.
ARG ANKICONNECT_VERSION=26.11.22.0 ANKICONNECT_COMMIT=d9165b4c563ee01ceb3f7c4daaa034eefaabffc6
RUN git clone --depth 1 --branch ${ANKICONNECT_VERSION} https://git.sr.ht/~foosoft/anki-connect /src \
    && test "$(git -C /src rev-parse HEAD)" = ${ANKICONNECT_COMMIT}

FROM ${DEBIAN_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates python3 tzdata \
      libasound2t64 libdbus-1-3 libegl1 libfontconfig1 libgl1 libglib2.0-0t64 libgssapi-krb5-2 liblcms2-2 libminizip1t64 \
      libnspr4 libnss3 libopus0 libsnappy1v5 libwebp7 libwebpdemux2 libwebpmux3 libxcomposite1 libxdamage1 libxfixes3 \
      libxkbcommon0 libxkbfile1 libxrandr2 libxtst6 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/anki /opt/anki
COPY --from=build /src/plugin /opt/addons/2055492159
COPY addon /opt/addons/zuke
COPY start.py /opt/
RUN useradd --uid 1000 anki && install -d -o anki -g anki -m 700 /data
USER anki
# There is no screen. Anki draws into memory.
ENV LANG=C.UTF-8 HOME=/tmp QT_QPA_PLATFORM=offscreen QTWEBENGINE_DISABLE_SANDBOX=1 QTWEBENGINE_CHROMIUM_FLAGS=--disable-gpu PYTHONUNBUFFERED=1
EXPOSE 8765 8766
CMD ["/opt/anki/bin/python", "/opt/start.py"]
