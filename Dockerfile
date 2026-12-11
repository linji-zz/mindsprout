FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY requirements.txt ./
RUN python3 -m venv /opt/python && /opt/python/bin/pip install --no-cache-dir -r requirements.txt
ENV PATH="/opt/python/bin:${PATH}"
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY .pi ./.pi
COPY tests ./tests
RUN npm run build
COPY data/course /opt/seed/course
COPY .deploy/seed/learning.sqlite /opt/seed/learning.sqlite
COPY 原始教材 ./原始教材
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 LEARNING_DATA_DIR=/persistent
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "scripts/start-cloud.mjs"]
