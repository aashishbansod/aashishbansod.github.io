FROM node:22-alpine
ENV NODE_ENV=production PORT=4319 CLAMD_HOST=clamav CLAMD_PORT=3310
WORKDIR /app
COPY --chown=node:node server.mjs ./server.mjs
USER node
EXPOSE 4319
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD node -e "fetch('http://127.0.0.1:4319/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
