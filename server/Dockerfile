FROM node:22-alpine
WORKDIR /app
COPY package.json index.mjs ./
USER node
ENV CACHE_DIR=/tmp/cycly-cache
EXPOSE 8787
CMD ["node", "index.mjs"]
