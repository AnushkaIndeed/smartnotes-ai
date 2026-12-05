from fastapi.testclient import TestClient

from main import app

client = TestClient(app)  # used without `with`, so the model is not loaded


def _body(key):
    return {"doc_id": "d1", "user_id": "u1", "file_key": key}


def test_ingest_rejects_path_traversal():
    assert client.post("/ingest", json=_body("../secret.pdf")).status_code == 400


def test_ingest_rejects_absolute_paths():
    assert client.post("/ingest", json=_body("/etc/passwd")).status_code == 400


def test_ingest_missing_file_is_404():
    assert client.post("/ingest", json=_body("u1/missing.pdf")).status_code == 404


def test_ingest_requires_fields():
    assert client.post("/ingest", json={"doc_id": "d1"}).status_code == 422
    
def test_ingest_rejects_replace_with_a_later_start_page():
    body = {**_body("u1/x.pdf"), "start_page": 26, "replace": True}
    assert client.post("/ingest", json=body).status_code == 400


def test_ingest_rejects_end_before_start():
    body = {**_body("u1/x.pdf"), "start_page": 10, "end_page": 5, "replace": False}
    assert client.post("/ingest", json=body).status_code == 400


def test_ingest_rejects_page_zero():
    body = {**_body("u1/x.pdf"), "start_page": 0, "replace": False}
    assert client.post("/ingest", json=body).status_code == 422


def test_inspect_rejects_path_traversal():
    assert client.post("/inspect", json={"file_key": "../secret.pdf"}).status_code == 400


def test_inspect_missing_file_is_404():
    assert client.post("/inspect", json={"file_key": "u1/missing.pdf"}).status_code == 404

def test_count_requires_both_ids():
    assert client.post("/count", json={"doc_id": "d1"}).status_code == 422
    assert client.post("/count", json={"doc_id": "", "user_id": "u1"}).status_code == 422

def test_delete_requires_both_ids():
    assert client.post("/delete", json={"doc_id": "d1"}).status_code == 422
    assert client.post("/delete", json={"doc_id": "", "user_id": "u1"}).status_code == 422
    assert client.post("/delete", json={"doc_id": "d1", "user_id": ""}).status_code == 422