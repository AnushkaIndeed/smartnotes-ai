FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 HF_HOME=/models
WORKDIR /app

# Install the CPU-only PyTorch wheel rather than the much larger CUDA build.
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu

COPY requirements.docker.txt .
RUN pip install --no-cache-dir -r requirements.docker.txt

# Cache the default model in the image so first startup does not need a model download.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')"

COPY . .
RUN useradd -u 1000 -m app && mkdir -p /data/storage \
    && chown -R app:app /app /data /models

USER app
EXPOSE 8001
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
