# H-Global Studio: server-rendered React Router app.
# docker build -t hg-studio hg-studio && docker run -p 3001:3001 -e HG_SERVER_URL=http://hg-server:8080 hg-studio
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3001
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
USER node
EXPOSE 3001
CMD ["npm", "start"]
