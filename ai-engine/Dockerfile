# ============================================================
# AI Engine — Dockerfile
# ============================================================
# python:3.11-slim keeps the image small for the i3 laptop.
# Heavy ML frameworks (TensorFlow, PyTorch) are NOT installed.
# Only: fastapi, uvicorn, scikit-learn, joblib, pandas, numpy.
#
# Build & run (from repo root):
#   docker-compose up --build ai-engine
#
# IMPORTANT: Train the model BEFORE starting this container:
#   docker-compose run --rm ai-engine python train_model.py
# ============================================================

FROM python:3.11-slim

# Prevent .pyc files and enable unbuffered stdout/stderr
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Install OS-level build tools (needed by some numpy/scipy wheels)
# Using --no-install-recommends to keep the layer thin
RUN apt-get update && \
    apt-get install -y --no-install-recommends gcc && \
    rm -rf /var/lib/apt/lists/*

# Install Python dependencies first (layer-cached unless requirements change)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy the rest of the application code
COPY . .

# Expose the port uvicorn listens on
EXPOSE 8001

# Health check so docker-compose waits until the service is ready
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8001/health')"

# Start the FastAPI service via uvicorn
# --host 0.0.0.0 makes it reachable from other Docker containers
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
