FROM node:20-alpine
WORKDIR /app
COPY server.js ./
COPY public ./public
RUN mkdir -p /app/data && chown -R node:node /app/data
ENV HOST=0.0.0.0 \
    PORT=3080 \
    DATA_DIR=/app/data \
    NODE_ENV=production
USER node
VOLUME ["/app/data"]
EXPOSE 3080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3080/api/me >/dev/null 2>&1 || [ $? -eq 8 ]
CMD ["node", "server.js"]
