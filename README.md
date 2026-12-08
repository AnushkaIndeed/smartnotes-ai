# ✦ SmartNotes AI

**Ask questions about long PDFs and get answers with page citations.** Upload a document, keep reading while it is indexed in the background, then chat with it. Select a citation to jump to its page in the viewer.

**V2 walkthrough:** [Watch on YouTube](https://youtu.be/Ux8MkgCrpA8) · [Open the demo GIF](docs/media/smartnotes-V2-Demo.gif)

**Earlier V1 hosted demo:** [smartnotes-ai-alpha.vercel.app](https://smartnotes-ai-alpha.vercel.app). It does not run the V2 document-processing pipeline described below.

## Run V2 yourself

V2 is designed to be self-hosted. Docker Compose starts six services on your machine: the web client, API, worker, PDF processor, Redis, and Qdrant. MongoDB is provided separately through your connection string.

### Requirements

- Docker Desktop with Compose
- Several GB of free disk space for the images and embedding model
- A MongoDB connection string reachable from Docker
- A Gemini API key for Gemini chat, or a running Ollama service for local chat

### Start the application

Clone the V2 branch explicitly so the instructions work even while GitHub's default branch is still V1:

```sh
git clone --branch v2-document-intelligence --single-branch https://github.com/AnushkaIndeed/smartnotes-ai.git
cd smartnotes-ai
cp .env.example .env
```

Edit the root `.env` file. Set `MONGO_URI` and a private `JWT_SECRET` (generate one with `openssl rand -hex 32`). For Gemini, set `LLM_PROVIDER=gemini` and `GEMINI_API_KEY`. For Ollama, set `LLM_PROVIDER=ollama` and configure `OLLAMA_URL` and `OLLAMA_MODEL`.

Then build and start the stack:

```sh
docker compose up --build -d
docker compose ps
```

Open [http://localhost:8080](http://localhost:8080), register an account, and upload a PDF. The first build downloads CPU PyTorch and the embedding model; startup then loads the cached model. Wait until the processor and API show as healthy in `docker compose ps`.

The full application stores uploaded PDFs, vectors, and queued jobs in Docker volumes on the host. MongoDB data lives wherever `MONGO_URI` points. If you choose Gemini, the question and retrieved document passages are sent to Google for answer generation. Ollama sends prompts to the Ollama service you configure.

### Choose an answer model

| Provider | Example configuration | Data handling |
|---|---|---|
| Gemini | `LLM_PROVIDER=gemini`, `GEMINI_API_KEY=...`, `GEMINI_MODEL=gemini-2.5-flash` | The question and retrieved passages are sent to Google's API. |
| Ollama | `LLM_PROVIDER=ollama`, `OLLAMA_URL=http://host.docker.internal:11434`, `OLLAMA_MODEL=qwen3:4b` | Uses the Ollama service you run; see [Ollama](https://ollama.com). |

### Verify the app

Run the API, note, upload, and indexing smoke check:

```sh
node scripts/smoke.js
```

Add `--chat` to also check that a document question returns a non-empty answer:

```sh
node scripts/smoke.js --chat
```

The script creates one temporary test user, a note, and a sample PDF upload. It deletes the note and PDF afterward; the test user remains in MongoDB. It does not test cross-user access control.

### Stop the stack and protect your data

```sh
docker compose down
```

This stops containers and keeps the data volumes. `docker compose down -v` deletes the local databases, vectors, queued jobs, and uploaded PDFs; use it only when you intend to erase that data.

### Troubleshooting

| Symptom | What to check |
|---|---|
| `MONGO_URI` or `JWT_SECRET` error | Set both values in the root `.env`. |
| Page shows 502 just after startup | The API may still be starting; check `docker compose logs api`. |
| Processor is still starting | It may be loading the embedding model for the first time; wait for it to become healthy. |
| Gemini chat says the API key is missing | Set `GEMINI_API_KEY` in `.env`, then run `docker compose up -d api worker`. |
| Container cannot reach Ollama | Ollama must be running, and `OLLAMA_URL` must be reachable from Docker. The default is `http://host.docker.internal:11434`. |
| PDF upload is rejected | Check `MAX_UPLOAD_MB` and `MAX_PDF_PAGES` in `.env`. |

## What it does

- **Answers with page citations.** SmartNotes retrieves relevant passages from the selected document and maps source markers back to PDF page numbers. It can say when the document does not contain an answer.
- **Indexes in the background.** Uploads enter a queue and the worker processes pages in batches with visible progress, so you can read while indexing continues.
- **Recovers interrupted jobs.** Processing retries with backoff, resumes from saved checkpoints, and checks the final vector count. A recovery run was also measured after interrupting the worker.
- **Jumps to cited pages.** Select a citation to navigate the PDF viewer to that page.
- **Keeps documents private by account.** API and vector queries are scoped to the signed-in user.
- **Includes notes.** Create and edit notes, organize them in folders, and ask questions about them.

## Architecture

```mermaid
flowchart LR
  web["React client<br/>served by Nginx"] --> api["Express API"]
  api --> mongo[("MongoDB<br/>users, notes, status")]
  api --> redis[("Redis<br/>BullMQ queue")]
  api --> storage[("PDF storage volume")]
  api --> proc["FastAPI processor"]
  api --> llm["Gemini or Ollama"]
  redis --> worker["Node job worker"]
  worker --> mongo
  worker --> proc
  proc --> storage
  proc --> qdrant[("Qdrant<br/>vectors")]
```

**Upload:** The API validates and stores the PDF, records it in MongoDB as queued, adds a Redis job, and responds. The worker asks the processor to extract and index page batches. The processor uses PyMuPDF for extraction, creates page-bound chunks, embeds them with a sentence-transformer model, and stores vectors in Qdrant. The worker checkpoints progress and verifies the final vector count.

**Chat:** The API checks document ownership, asks the processor to embed the question and search Qdrant for relevant chunks, then sends those passages to the configured answer model. It maps source markers in the response to page numbers; the model does not generate citation page numbers itself.

## Evaluation and benchmarks

These local results are described in more detail in [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md). They come from a small question set and a single development machine, so they are measurements rather than service-level guarantees.

| Measure | Result |
|---|---|
| Retrieval at the app's default 500-character chunks / 80-character overlap | Hit@5: 14/15 (93%); MRR: 0.817, across 15 answerable questions |
| Largest synthetic PDF | 1,000 pages; 7.93 s median indexing pipeline time; 711 MB peak RSS; about 20.9 MiB Qdrant storage delta |
| Largest real PDF | 991 pages; 7.76 s median pipeline time; 774 MB peak RSS; about 13.9 MB storage delta |
| Baseline retrieval request latency | p50 11 ms / p95 15 ms for 100 requests, including question embedding and Qdrant search |
| Blind-graded answer comparison | Gemini 2.5 Flash: 1.94/2 average; Ollama Qwen3 4B: 1.22/2 average; neither made an unsupported claim in this run |

The LLM comparison used 18 questions about a 50-page Computer Networks handbook. Ollama timed out on seven questions in that run. Full methods, settings, and limitations are in the benchmark report.

## Design decisions

- **Separate Python processor.** PDF extraction and embedding use Python libraries, and the model stays loaded between requests. The Node API does not load the embedding model.
- **Repeatable ingestion.** Deterministic chunk IDs let retries overwrite prior vectors instead of duplicating them.
- **Page-bound chunks.** Chunks do not cross page boundaries, so each source points to one PDF page.
- **Redis and BullMQ.** Uploads return promptly while a separate worker handles retries, backoff, and recovery. A MongoDB-backed queue could reduce service count, but BullMQ provides the queue features used here.
- **Pluggable answer model.** Gemini and Ollama use one interface and are selected through environment variables.
- **Separate data stores.** MongoDB stores users, notes, and document status; Qdrant stores searchable document chunks.

## Security and limitations

- Passwords are hashed with bcrypt; API sessions use signed, expiring JWTs.
- Document and vector access is scoped to the authenticated user.
- The processor is not exposed outside the Docker network in the full Compose setup.
- Uploaded files are stored outside the public web directory, and storage paths are checked.
- Deleting a document removes its queued job, vectors, stored PDF, and database record.
- The prompt instructs the model to ignore instructions found inside documents. This reduces prompt-injection risk but does not eliminate it.
- OCR is not implemented; scanned PDFs without extractable text cannot be indexed for search.
- The hosted website is the earlier V1 app. The V2 pipeline is currently self-hosted; hosted V2 deployment is future work.
- PDF files are stored in a local Docker volume, so multiple API servers need shared storage.
- Retrieval benchmarks use a small labeled question set and include synthetic performance documents.

## Local development

Use either the complete Docker Compose setup above or the host-run development setup below. Do not run a host worker against the full Compose stack: Docker service names such as `redis` only resolve inside the Docker network.

To run the API, worker, processor, and Vite client directly on your Mac, start with the development data services. If the full stack is running, stop it first with `docker compose down` (without `-v`, to keep data):

```sh
docker compose -f docker-compose.dev.yml up -d
```

Configure `server/.env` for MongoDB, JWT, `REDIS_URL=redis://localhost:6379`, and `PROCESSOR_URL=http://localhost:8001`. Start each service in its own Terminal tab from the repository root. For the processor, create its virtual environment and install dependencies on the first run; share PDF storage with the API using `STORAGE_DIR=../server/storage`:

```sh
cd processor
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
STORAGE_DIR=../server/storage uvicorn main:app --reload --port 8001
```

```sh
cd server && npm install && npm run dev
```

```sh
cd server && npm run dev:worker
```

```sh
cd client && npm install && npm run dev
```

The Vite client is available at [http://localhost:5173/app](http://localhost:5173/app). Its development API URL is set in `client/.env.development`.

Run the existing checks with:

```sh
cd server && npm test
cd ../processor && .venv/bin/python -m pytest -q
cd ../client && npm run build
```

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, Tailwind CSS, Nginx |
| API | Node.js, Express, JWT, Multer |
| Queue and worker | BullMQ, Redis, Node.js |
| PDF processing | Python, FastAPI, PyMuPDF, sentence-transformers |
| Vector search | Qdrant |
| Database | MongoDB, Mongoose |
| Answer models | Google Gemini API or Ollama |
| Local deployment | Docker Compose |

## Licensing

The original SmartNotes project code is licensed under MIT; see [`LICENSE`](LICENSE). PyMuPDF is offered under the GNU AGPL or a commercial license. Its terms apply separately from this repository's MIT license; review the [official PyMuPDF licensing information](https://pymupdf.readthedocs.io/en/latest/about.html) before commercial use.

## Project structure

```text
client/       React app and Nginx configuration
server/       Express API, BullMQ worker, and tests
processor/    FastAPI service for PDF extraction, chunking, embeddings, and search
docs/         Product requirements, benchmarks, and sample PDF
scripts/      End-to-end smoke check
```

---

Built by [Anushka Kohli](https://github.com/AnushkaIndeed).
