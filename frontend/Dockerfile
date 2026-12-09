# syntax=docker/dockerfile:1
# Web front end served by Caddy, which also proxies the API and gets TLS certificates.
# Build context: the repository root (docker compose sets it).

FROM node:22-alpine AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
ARG VITE_API_BASE=""
ARG VITE_CONTENT_BASE=""
ARG VITE_BASE_PATH="/"
ENV VITE_API_BASE=$VITE_API_BASE VITE_CONTENT_BASE=$VITE_CONTENT_BASE VITE_BASE_PATH=$VITE_BASE_PATH
RUN npm run build

FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
EXPOSE 80 443 443/udp
