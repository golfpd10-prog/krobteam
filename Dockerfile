FROM node:20-alpine

# Needed by the Story-mode mux step (src/app/api/krobstudio/story/route.ts) --
# muxes Gemini TTS narration onto a Kling video via a real ffmpeg subprocess,
# not a JS library. Confirmed missing from this image (2026-08-17) before
# Story mode was built -- every other ffmpeg step in this project's history
# ran on the host directly, never inside this container, so nothing had
# caught the gap yet.
RUN apk add --no-cache ffmpeg

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0

EXPOSE 3001

CMD ["npm", "run", "start"]
