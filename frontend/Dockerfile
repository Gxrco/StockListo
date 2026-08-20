# syntax=docker/dockerfile:1
#
# Two targets:
#   target: dev      → Vite dev server, src/ arrives via bind mount, HMR on :5173
#   target: runtime  → static build served by nginx on :80
#
# node_modules always come from the image, never from the host — see .dockerignore.
# The dev compose service mounts individual files (src/, index.html, configs) rather
# than the whole directory, precisely so /app/node_modules is never shadowed.

# ── deps ──────────────────────────────────────────────────────────────────────
FROM node:20-alpine AS deps

WORKDIR /app

# npm ci needs both files and honours the lockfile — reproducible, unlike npm install.
COPY package.json package-lock.json ./
RUN npm ci

# ── dev ───────────────────────────────────────────────────────────────────────
FROM deps AS dev

COPY . .

EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5173"]

# ── build ─────────────────────────────────────────────────────────────────────
FROM deps AS build

COPY . .
# `npm run build` == `tsc --noEmit && vite build`, so a type error fails the image.
RUN npm run build

# ── runtime ───────────────────────────────────────────────────────────────────
FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
