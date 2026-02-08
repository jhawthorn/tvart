# syntax=docker/dockerfile:1

FROM node:16 AS node_builder
COPY package.json package-lock.json ./
RUN npm install
COPY src src
RUN npm run build

FROM python:3-slim
WORKDIR /app

# System dependencies
RUN apt-get update && apt-get install -y \
    libjpeg-dev zlib1g-dev \
    libvulkan1 libgomp1 \
    wget unzip \
    && rm -rf /var/lib/apt/lists/*

# Real-ESRGAN ncnn binary + models
RUN wget -q https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-ubuntu.zip \
    -O /tmp/realesrgan.zip \
    && unzip /tmp/realesrgan.zip -d /opt/realesrgan \
    && chmod +x /opt/realesrgan/realesrgan-ncnn-vulkan \
    && rm /tmp/realesrgan.zip \
    && apt-get purge -y wget unzip \
    && apt-get autoremove -y

COPY requirements.txt requirements.txt
RUN pip3 install -r requirements.txt

COPY --from=node_builder build build
COPY app.py app.py

EXPOSE 8080/tcp
CMD [ "waitress-serve", "--port=8080", "--threads=4", "app:app" ]
