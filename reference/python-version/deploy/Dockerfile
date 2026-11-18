FROM python:3.12-slim
WORKDIR /app
COPY backend/ /app/backend/
COPY web/ /app/web/
RUN useradd --uid 10001 --create-home manager && mkdir /data && chown manager:manager /data
USER manager
ENV HOST=0.0.0.0 PORT=8000 DATA_DIR=/data PYTHONUNBUFFERED=1
EXPOSE 8000
VOLUME ["/data"]
CMD ["python3", "backend/server.py"]
