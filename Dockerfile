# syntax=docker/dockerfile:1

# Pinned by digest so a rebuild later gives the same runtime. Refresh with:
#   docker buildx imagetools inspect node:24-alpine
ARG NODE_IMAGE=node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Hoisted, because Next's standalone tracer follows real paths rather than
# pnpm's symlinked store.
RUN pnpm install --frozen-lockfile --node-linker=hoisted

FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
# No secret is ever needed here. Build arguments stay readable in the image's
# history, so none should be added.
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

# One image for both containers. The worker is the same code with a different
# command, so the two can never run mismatched versions.
FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0

# yt-dlp reads playlists, transcripts, and links from sites without an API of their
# own. Sites change often, so rebuild now and then to pick up a newer version.
# ffmpeg, which it brings along anyway, cuts the audio for flashcards.
RUN apk add --no-cache yt-dlp ffmpeg

RUN addgroup -g 1001 -S nodejs && adduser -S -u 1001 -G nodejs zuke

COPY --from=build --chown=zuke:nodejs /app/.next/standalone ./
COPY --from=build --chown=zuke:nodejs /app/.next/static ./.next/static
# Owned by root, so the running app cannot rewrite its own code or schema.
COPY --from=build /app/db ./db
COPY --from=build /app/extension ./extension
COPY --from=build /app/dist ./dist
RUN mkdir -p .next/cache && chown zuke:nodejs .next .next/cache
# A new volume takes over the owner and mode of the folder it is mounted on.
ENV BACKUP_DIR=/backups BOOK_DIR=/books
RUN install -d -o zuke -g nodejs -m 700 /backups /books

# Only `node` is needed at run time.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn-v* /usr/local/bin/yarn /usr/local/bin/yarnpkg

USER zuke
EXPOSE 3000
CMD ["node", "server.js"]
