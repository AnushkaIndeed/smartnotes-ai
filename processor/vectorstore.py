import uuid

from qdrant_client import QdrantClient, models

from settings import COLLECTION, QDRANT_API_KEY, QDRANT_URL

# Fixed namespace so the same (doc, page, chunk) always maps to the same point ID.
_NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, "smartnotes-ai/chunks")


def get_client() -> QdrantClient:
    return QdrantClient(url=QDRANT_URL, api_key=QDRANT_API_KEY)


def point_id(doc_id: str, page: int, chunk_index: int) -> str:
    """Deterministic ID: re-ingesting a document overwrites its points instead of duplicating."""
    return str(uuid.uuid5(_NAMESPACE, f"{doc_id}:{page}:{chunk_index}"))


def ensure_collection(client: QdrantClient, dim: int) -> bool:
    """Create the collection and payload indexes if missing. Returns True if newly created."""
    if client.collection_exists(COLLECTION):
        existing = client.get_collection(COLLECTION).config.params.vectors.size
        if existing != dim:
            raise RuntimeError(
                f"Collection {COLLECTION} has vector size {existing}, but the model produces {dim}."
            )
        return False

    client.create_collection(
        collection_name=COLLECTION,
        vectors_config=models.VectorParams(size=dim, distance=models.Distance.COSINE),
    )
    for field in ("user_id", "doc_id"):
        client.create_payload_index(
            collection_name=COLLECTION,
            field_name=field,
            field_schema=models.PayloadSchemaType.KEYWORD,
        )
    return True


def _filter(doc_id: str | None = None, user_id: str | None = None) -> models.Filter | None:
    must = []
    if doc_id is not None:
        must.append(models.FieldCondition(key="doc_id", match=models.MatchValue(value=doc_id)))
    if user_id is not None:
        must.append(models.FieldCondition(key="user_id", match=models.MatchValue(value=user_id)))
    return models.Filter(must=must) if must else None


def upsert_chunks(client: QdrantClient, chunks: list[dict], vectors: list[list[float]],
                  doc_id: str, user_id: str) -> None:
    points = [
        models.PointStruct(
            id=point_id(doc_id, c["page"], c["chunk_index"]),
            vector=vec,
            payload={
                "user_id": user_id,
                "doc_id": doc_id,
                "page": c["page"],
                "chunk_index": c["chunk_index"],
                "chunk_id": f'{doc_id}:{c["page"]}:{c["chunk_index"]}',
                "text": c["text"],
                "extraction_method": "text",
            },
        )
        for c, vec in zip(chunks, vectors)
    ]
    client.upsert(collection_name=COLLECTION, points=points, wait=True)


def count_points(client: QdrantClient, doc_id: str | None = None, user_id: str | None = None) -> int:
    return client.count(
        collection_name=COLLECTION, count_filter=_filter(doc_id, user_id), exact=True
    ).count


def delete_document(client: QdrantClient, doc_id: str, user_id: str) -> None:
    """Delete a document's points. Requires BOTH ids so one user can't delete another's data."""
    client.delete(
        collection_name=COLLECTION,
        points_selector=models.FilterSelector(filter=_filter(doc_id, user_id)),
        wait=True,
    )
def search_filter(user_id: str, doc_ids: list[str] | None = None) -> models.Filter:
    """Every search is scoped to one user. doc_ids narrows it further (None = all of that user's docs)."""
    if not user_id:
        raise ValueError("user_id is required for every search")
    must = [models.FieldCondition(key="user_id", match=models.MatchValue(value=user_id))]
    if doc_ids is not None:  # an empty list matches nothing, it never widens the search
        must.append(models.FieldCondition(key="doc_id", match=models.MatchAny(any=doc_ids)))
    return models.Filter(must=must)


def search(client: QdrantClient, vector: list[float], user_id: str,
           doc_ids: list[str] | None = None, top_k: int = 5) -> list[dict]:
    response = client.query_points(
        collection_name=COLLECTION,
        query=vector,
        query_filter=search_filter(user_id, doc_ids),
        limit=top_k,
        with_payload=True,
    )
    return [
        {
            "score": round(p.score, 4),
            "doc_id": p.payload["doc_id"],
            "page": p.payload["page"],
            "chunk_id": p.payload["chunk_id"],
            "text": p.payload["text"],
        }
        for p in response.points
    ]

def list_documents(client: QdrantClient) -> dict[str, tuple[str, int]]:
    """doc_id -> (user_id, point count). Scrolls payloads only: fine locally, not for huge collections."""
    if not client.collection_exists(COLLECTION):
        return {}
    docs: dict[str, list] = {}
    offset = None
    while True:
        points, offset = client.scroll(
            collection_name=COLLECTION, limit=1000, offset=offset,
            with_payload=["doc_id", "user_id"], with_vectors=False,
        )
        for p in points:
            entry = docs.setdefault(p.payload["doc_id"], [p.payload["user_id"], 0])
            entry[1] += 1
        if offset is None:
            break
    return {doc_id: (user_id, n) for doc_id, (user_id, n) in docs.items()}