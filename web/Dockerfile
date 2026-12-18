# --- Build Vite -----------------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Les variables VITE_* sont figées dans le bundle au moment du build.
ARG VITE_OIDC_AUTHORITY=http://localhost:8080/realms/fleetsync
ARG VITE_OIDC_CLIENT_ID=fleetsync-web
ENV VITE_OIDC_AUTHORITY=$VITE_OIDC_AUTHORITY VITE_OIDC_CLIENT_ID=$VITE_OIDC_CLIENT_ID VITE_API_URL=
RUN npm run build

# --- Nginx non privilégié : fichiers statiques + relais vers l'API --------------------------
FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
