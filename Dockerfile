FROM node:22-bookworm
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils ffmpeg xvfb xauth && rm -rf /var/lib/apt/lists/*
COPY package.json ./
RUN npm install --omit=dev && npx playwright install --with-deps chromium && chmod -R a+rX /ms-playwright
COPY --chown=node:node . .
RUN chmod +x start.sh
USER node
ENV PORT=10000
EXPOSE 10000
CMD ["node", "server.js"]
