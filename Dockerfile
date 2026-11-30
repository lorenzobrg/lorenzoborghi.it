FROM node:26-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /site
ENV SITE_ROOT=/site NODE_ENV=production ASTRO_TELEMETRY_DISABLED=1
USER 1000:1000
CMD ["node", "cms/server.mjs"]
