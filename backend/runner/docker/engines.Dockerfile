# Image des moteurs de conversion. Chaque tâche tourne dans un conteneur jetable
# créé à partir de cette image : pas de réseau, lecture seule, utilisateur non root.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
# unrar : composant non-free de Debian, seul outil qui ouvre tous les RAR protégés (licence : usage libre pour extraire).
RUN sed -i 's/^Components: main$/Components: main non-free/' /etc/apt/sources.list.d/debian.sources \
    && apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
      ghostscript qpdf ffmpeg imagemagick libraw-bin 7zip unrar zip \
      fonts-dejavu fonts-liberation2 fonts-crosextra-carlito fonts-crosextra-caladea \
      fonts-noto-core fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home --shell /usr/sbin/nologin engine

COPY --chmod=0755 docker/fileo-unarchive /usr/local/bin/fileo-unarchive

USER 1000:1000
WORKDIR /work
