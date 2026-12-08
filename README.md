# SmartNotes AI

SmartNotes lets you write notes, upload PDFs, and chat with information from your own documents. This repository contains a React client, a Node.js API and background worker, and a Python document-processing service.

**Live V1 demo:** [smartnotes-ai-alpha.vercel.app](https://smartnotes-ai-alpha.vercel.app) · **API:** [smartnotes-ai-backend-silh.onrender.com](https://smartnotes-ai-backend-silh.onrender.com)

**V2 walkthrough:** [Watch on YouTube](https://youtu.be/Ux8MkgCrpA8) · [Open the demo GIF](docs/media/smartnotes-V2-Demo.gif)

## Features

- JWT authentication and user-scoped notes and files
- Notes with create, edit, delete, and folder organization
- PDF uploads with asynchronous extraction and indexing
- Resumable, batched document processing with retry handling
- Semantic search over document chunks, with page citations in AI answers
- Gemini or local Ollama as the answer-generation provider

## Architecture

```text
React client → Nginx → Node/Express API → MongoDB
                         ├── Redis/BullMQ → Node worker
                         └── Python processor → Qdrant
```

The API stores uploaded PDFs in a shared data volume and queues processing in Redis. A separate worker reads the job, asks the Python service to index pages, and writes vectors to Qdrant. A MongoDB connection string is supplied by the operator; this repository does not run MongoDB in Compose.

## Self-host with Docker Compose

### Requirements

- Docker Desktop with Compose
- A MongoDB connection string reachable by Docker (for example, MongoDB Atlas)
- A Gemini API key for chat, or an Ollama service reachable from the containers

### Configure

From the repository root, create a private environment file and edit it with your own values:

```sh
cp .env.example .env
openssl rand -hex 32
```

Paste the generated value into `JWT_SECRET` in `.env`; add your MongoDB connection string to `MONGO_URI`. For Gemini chat, set `GEMINI_API_KEY`. To use Ollama, set `LLM_PROVIDER=ollama`, and make sure the selected model is already available to Ollama. Do not commit `.env` or put keys in the README.

### Run the full application

```sh
docker compose config
docker compose up --build -d
docker compose ps
```

Open [http://localhost:8080](http://localhost:8080). The first processor image build downloads CPU-only PyTorch and caches the default embedding model, so the build is large and can take several minutes. Subsequent starts reuse Docker’s build cache.

The root Compose file runs the client, API, worker, processor, Qdrant, and Redis. The separate `docker-compose.dev.yml` starts only Qdrant and Redis for development when the API and processor run directly on the host:

```sh
docker compose -f docker-compose.dev.yml up -d
```

Both Compose files use the same folder-derived project name, Qdrant version, Redis service, and named data volumes. `docker compose down` stops containers while keeping data. `docker compose down -v` deletes the named databases and uploaded files; use it only when you intentionally want to erase local data.

### Test the running app

Generate a small, text-based sample PDF:

```sh
cd processor
.venv/bin/python make_sample.py 12 ../docs/sample/sample.pdf
cd ..
```

Run the end-to-end smoke check:

```sh
node scripts/smoke.js
```

Add `--chat` to also call the configured language model. The script creates a temporary user, note, and PDF upload, checks that indexing completes, and removes the note and PDF afterward. The test user remains in MongoDB. To test another server URL, pass `--api http://localhost:PORT/api`.

Useful checks:

```sh
cd server && npm test
cd ../processor && .venv/bin/python -m pytest
cd ../client && npm run build
```

## Local development

- **API:** `cd server && npm install && npm run dev`
- **Worker:** `cd server && npm run dev:worker`
- **Processor:** `cd processor && uvicorn main:app --reload --port 8001`
- **Client:** `cd client && npm install && npm run dev`

Set the corresponding local environment variables in `server/.env`, the processor environment, and the client’s Vite environment. Do not put secrets in tracked files.

## Repository layout

```text
client/                   React/Vite app, Dockerfile, and Nginx proxy config
server/                   Express API, BullMQ worker, tests, and Dockerfile
processor/                PDF extraction, embeddings, Qdrant API, and Dockerfile
docs/sample/              Generated PDF used by the end-to-end smoke check
scripts/smoke.js          API, note, upload, indexing, and optional chat check
docker-compose.yml        Full self-hosted application stack
docker-compose.dev.yml    Local Qdrant and Redis services for development
.env.example              Environment-variable template; copy to private .env
```

## Validation record

- Local Docker image build: 1m52s for the first successful incremental BuildKit run; an earlier failed attempt had already downloaded several base layers and Python packages. The final source refresh rebuilt in 10.6s from cache. A clean machine will take longer.
- Built images: `smartnotes-ai-client:latest` (76.4 MB), `smartnotes-ai-api:latest` (560 MB), `smartnotes-ai-worker:latest` (560 MB), and `smartnotes-ai-processor:latest` (2.43 GB).
- Data services: `qdrant/qdrant:v1.20.2` (296 MB locally) and `redis:7-alpine` (59.3 MB locally).

Sizes are the local Docker image sizes reported after the build; they vary by platform and image updates.

## Security and data

Compose binds the web interface to `127.0.0.1` by default. Change the bind address deliberately before exposing it to a network. MongoDB credentials, JWT secrets, and model API keys belong in the ignored `.env` file. Uploaded PDFs are stored in the `document_storage` volume; vectors and queued jobs are stored in the Qdrant and Redis volumes.

## License

Original project code is available under the MIT License. Third-party dependencies and assets remain subject to their respective licenses; see [LICENSE](LICENSE).

Built by [Anushka Kohli](https://github.com/AnushkaIndeed).
