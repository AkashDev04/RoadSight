FROM node:20-alpine
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install --no-audit --no-fund
COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts
COPY tests ./tests
ENV NODE_ENV=development
EXPOSE 4000
CMD ["npm", "run", "start"]
