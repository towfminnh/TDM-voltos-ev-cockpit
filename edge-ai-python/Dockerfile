FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app

WORKDIR /app

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r /app/requirements.txt

COPY voltos_ai /app/voltos_ai
COPY models /app/models
COPY tests /app/tests

# Default runs the ONNX inference daemon; override CMD for simulator
EXPOSE 8090

CMD ["python", "-m", "voltos_ai.inference_daemon"]
