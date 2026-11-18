# Node.js 22+ 内置 SQLite，无需 npm install（零第三方依赖）
FROM node:22-alpine

WORKDIR /app
COPY server/ ./server/
COPY web/ ./web/
COPY start.sh ./start.sh

ENV HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data \
    NODE_ENV=production
RUN mkdir -p /data && chmod +x /app/start.sh

VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/server.js"]
