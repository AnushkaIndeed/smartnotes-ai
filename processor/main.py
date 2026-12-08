import hmac
import os
import time
from contextlib import asynccontextmanager
import pipeline
from storage import resolve_storage_path
from extract import count_pages
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field

import embedder
import vectorstore
from settings import COLLECTION


@asynccontextmanager
async def lifespan(app: FastAPI):
    embedder.get_model()  # load the model once at startup, not on the first question
    app.state.qdrant = vectorstore.get_client()
    for attempt in range(30):
        try:
            vectorstore.ensure_collection(app.state.qdrant, embedder.dimension())
            break
        except Exception:
            if attempt == 29:
                app.state.qdrant.close()
                raise
            time.sleep(2)
    yield
    app.state.qdrant.close()


app = FastAPI(title="SmartNotes processor", lifespan=lifespan)


def require_internal_key(x_internal_key: str | None = Header(default=None)):
    """If PROCESSOR_API_KEY is set, callers must send it in the X-Internal-Key header."""
    expected = os.getenv("PROCESSOR_API_KEY")
    if expected and not hmac.compare_digest((x_internal_key or "").encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Invalid internal key")


class SearchRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    user_id: str = Field(min_length=1)
    doc_ids: list[str] | None = Field(default=None, min_length=1)
    top_k: int = Field(default=5, ge=1, le=20)


class Hit(BaseModel):
    doc_id: str
    page: int
    chunk_id: str
    score: float
    text: str


class SearchResponse(BaseModel):
    results: list[Hit]
    took_ms: int
    embed_ms: int
    search_ms: int


@app.get("/health")
def health():
    return {"status": "ok", "collection": COLLECTION}


# Plain `def`, not `async def`: embedding is CPU-bound, so FastAPI runs it in a worker thread
# instead of blocking the event loop.
@app.post("/search", response_model=SearchResponse, dependencies=[Depends(require_internal_key)])
def search_endpoint(req: SearchRequest, request: Request):
    t0 = time.perf_counter()
    vector = embedder.embed_texts([req.question])[0]
    t1 = time.perf_counter()
    results = vectorstore.search(request.app.state.qdrant, vector, req.user_id, req.doc_ids, req.top_k)
    t2 = time.perf_counter()
    return {
        "results": results,
        "took_ms": round((t2 - t0) * 1000),
        "embed_ms": round((t1 - t0) * 1000),
        "search_ms": round((t2 - t1) * 1000),
    }
def _resolve(file_key: str):
    try:
        return resolve_storage_path(file_key)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="File not found in storage")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


class InspectRequest(BaseModel):
    file_key: str = Field(min_length=1)


class InspectResponse(BaseModel):
    pages: int


@app.post("/inspect", response_model=InspectResponse, dependencies=[Depends(require_internal_key)])
def inspect_endpoint(req: InspectRequest):
    path = _resolve(req.file_key)
    try:
        return {"pages": count_pages(path)}
    except ValueError as exc:  # e.g. "PDF is encrypted"
        raise HTTPException(status_code=422, detail=str(exc))
    except RuntimeError:  # PyMuPDF raises these for corrupt files
        raise HTTPException(status_code=422, detail="Could not read this PDF")


class IngestRequest(BaseModel):
    doc_id: str = Field(min_length=1)
    user_id: str = Field(min_length=1)
    file_key: str = Field(min_length=1)  # path relative to STORAGE_DIR
    start_page: int = Field(default=1, ge=1)
    end_page: int | None = Field(default=None, ge=1)
    replace: bool = True  # delete the document's old points first (only valid from page 1)


class IngestResponse(BaseModel):
    doc_id: str
    pages: int        # pages processed in this call
    total_pages: int  # pages in the whole PDF
    chunks: int
    weak_pages: int
    seconds: float


@app.post("/ingest", response_model=IngestResponse, dependencies=[Depends(require_internal_key)])
def ingest_endpoint(req: IngestRequest, request: Request):
    if req.replace and req.start_page != 1:
        raise HTTPException(status_code=400, detail="replace is only allowed when start_page is 1")
    if req.end_page is not None and req.end_page < req.start_page:
        raise HTTPException(status_code=400, detail="end_page must be >= start_page")

    path = _resolve(req.file_key)
    try:
        return pipeline.ingest_pdf(
            request.app.state.qdrant, path, req.doc_id, req.user_id,
            replace=req.replace, start_page=req.start_page, end_page=req.end_page,
        )
    except ValueError as exc:  # encrypted PDF, or start_page past the end
        raise HTTPException(status_code=422, detail=str(exc))
    except RuntimeError:  # corrupt file
        raise HTTPException(status_code=422, detail="Could not read this PDF")

class CountRequest(BaseModel):
    doc_id: str = Field(min_length=1)
    user_id: str = Field(min_length=1)


class CountResponse(BaseModel):
    chunks: int


@app.post("/count", response_model=CountResponse, dependencies=[Depends(require_internal_key)])
def count_endpoint(req: CountRequest, request: Request):
    return {"chunks": vectorstore.count_points(request.app.state.qdrant, req.doc_id, req.user_id)}


class DeleteRequest(BaseModel):
    doc_id: str = Field(min_length=1)
    user_id: str = Field(min_length=1)


class DeleteResponse(BaseModel):
    deleted: int


@app.post("/delete", response_model=DeleteResponse, dependencies=[Depends(require_internal_key)])
def delete_endpoint(req: DeleteRequest, request: Request):
    """Remove all vectors of one document. Needs BOTH ids, so one user can't delete another's data."""
    client = request.app.state.qdrant
    before = vectorstore.count_points(client, req.doc_id, req.user_id)
    vectorstore.delete_document(client, req.doc_id, req.user_id)
    return {"deleted": before}
