FROM node:22-alpine
WORKDIR /app
COPY . .
RUN rm -rf data && adduser -D -H crm && mkdir -p /app/data && chown crm /app/data
USER crm
ENV NODE_ENV=production DATA_DIR=/app/data
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK CMD wget -qO- http://localhost:3000/healthz || exit 1
CMD ["node", "server.js"]
