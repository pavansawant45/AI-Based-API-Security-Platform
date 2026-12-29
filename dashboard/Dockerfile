# ─────────────────────────────────────────────────────────────
# Stage 1: Build static React bundle with Vite
# Uses node:18-alpine (lightweight & shares base with gateway)
# ─────────────────────────────────────────────────────────────
FROM node:18-alpine AS builder

WORKDIR /app

# Install dependencies first for better layer caching
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

# Copy source and build with gateway URL baked into bundle
COPY . .
ARG VITE_GATEWAY_URL=http://localhost:3000
ENV VITE_GATEWAY_URL=$VITE_GATEWAY_URL
RUN npm run build

# ─────────────────────────────────────────────────────────────
# Stage 2: Serve static files via minimal nginx:alpine
# ─────────────────────────────────────────────────────────────
FROM nginx:alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
