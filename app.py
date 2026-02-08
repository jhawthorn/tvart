import base64
import io
import os
import subprocess
import sys
import logging
import tempfile
import threading

from flask import Flask, Response, render_template, redirect, jsonify, request
from openai import OpenAI
from PIL import Image
from samsungtvws import SamsungTVWS

logging.basicConfig(level=logging.INFO)

app = Flask(__name__,
        static_url_path="/",
        static_folder='build'
        )
app.config['MAX_CONTENT_LENGTH'] = 100 * 1000 * 1000

tv_ip = os.environ.get('TV_IP') or "192.168.1.106"
tv = SamsungTVWS(tv_ip, token_file="/app/data/samsung-token.txt")
tv_lock = threading.Lock()

openai_client = OpenAI()  # reads OPENAI_API_KEY from env

THUMBNAIL_CACHE_DIR = "/app/data/thumbnails"
os.makedirs(THUMBNAIL_CACHE_DIR, exist_ok=True)

REALESRGAN_BIN = "/opt/realesrgan/realesrgan-ncnn-vulkan"
TARGET_W, TARGET_H = 3840, 2160

@app.route("/")
def index():
    return app.send_static_file('index.html')

@app.route("/api/available.json")
def list_available():
    art = tv.art()
    available = art.available()
    available.sort(key=lambda x: x["image_date"])
    available.reverse()

    current = art.get_current()["content_id"]

    raw_mattes = art.get_matte_list()
    matte_list = [x["matte_type"] if isinstance(x, dict) else x for x in raw_mattes]

    # Remove duplicates
    seen = set()
    available = [x for x in available if x['content_id'] not in seen and (seen.add(x['content_id']) or True)]

    for a in available:
        a["selected"] = (a['content_id'] == current)

    # Fetch missing thumbnails in batch
    missing = [a['content_id'] for a in available
               if not os.path.exists(os.path.join(THUMBNAIL_CACHE_DIR, a['content_id'] + ".jpg"))]
    if missing:
        try:
            thumbnails = art.get_thumbnail_list(missing)
            for name, data in thumbnails.items():
                content_id = name.rsplit(".", 1)[0]
                cache_path = os.path.join(THUMBNAIL_CACHE_DIR, content_id + ".jpg")
                with open(cache_path, "wb") as f:
                    f.write(data)
            logging.info("Cached %d thumbnails", len(thumbnails))
        except Exception as e:
            logging.error("Failed to fetch thumbnails: %s", e)

    return jsonify({
        "available": available,
        "matte_list": matte_list,
        })

@app.route("/api/select/<content_id>", methods=["POST"])
def set_artwork(content_id):
    tv.art().select_image(content_id)
    return jsonify({"success": True})

@app.route("/api/delete/<content_id>", methods=["POST"])
def delete_artwork(content_id):
    tv.art().delete(content_id)
    return jsonify({"success": True})

@app.route("/api/preview/<content_id>.jpg")
def preview(content_id):
    cache_path = os.path.join(THUMBNAIL_CACHE_DIR, content_id + ".jpg")
    if not os.path.exists(cache_path):
        return Response(status=404)
    with open(cache_path, "rb") as f:
        thumbnail = f.read()
    response = Response(thumbnail, mimetype='image/jpeg')
    response.cache_control.max_age = 86400
    return response

def upscale_pil_image(image, scale=4):
    """Upscale a PIL Image with Real-ESRGAN, returns PIL Image."""
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp_in:
        image.save(tmp_in, format="PNG")
        tmp_in_path = tmp_in.name

    tmp_out_path = tmp_in_path.replace(".png", "_upscaled.png")

    try:
        subprocess.run([
            REALESRGAN_BIN,
            "-i", tmp_in_path,
            "-o", tmp_out_path,
            "-s", str(scale),
            "-n", "realesrgan-x4plus",
            "-g", "-1",
            "-f", "png",
        ], check=True, capture_output=True, timeout=300)

        result = Image.open(tmp_out_path)
        result.load()
        return result
    finally:
        os.unlink(tmp_in_path)
        if os.path.exists(tmp_out_path):
            os.unlink(tmp_out_path)


@app.route("/api/generate", methods=["POST"])
def generate():
    prompt = request.json.get("prompt")
    quality = request.json.get("quality", "medium")
    matte = request.json.get("matte", "none")

    logging.info("Generate request: prompt=%s, quality=%s, matte=%s", prompt, quality, matte)

    result = openai_client.images.generate(
        model="gpt-image-1",
        prompt=prompt,
        size="1536x1024",
        quality=quality,
        output_format="png",
        n=1,
    )

    image_bytes = base64.b64decode(result.data[0].b64_json)
    image = Image.open(io.BytesIO(image_bytes))

    image = image.resize((TARGET_W, TARGET_H), Image.LANCZOS)

    buf = io.BytesIO()
    image.convert("RGB").save(buf, format="JPEG", quality=95)
    data = buf.getvalue()

    upload_result = tv.art().upload(data, file_type="jpg", matte=matte)
    logging.info("Generate upload result: %s", upload_result)

    content_id = upload_result.get("content_id") if isinstance(upload_result, dict) else None
    if content_id:
        thumb = image.copy()
        thumb.thumbnail((320, 180), Image.LANCZOS)
        thumb_buf = io.BytesIO()
        thumb.convert("RGB").save(thumb_buf, format="JPEG", quality=80)
        cache_path = os.path.join(THUMBNAIL_CACHE_DIR, content_id + ".jpg")
        with open(cache_path, "wb") as f:
            f.write(thumb_buf.getvalue())

    return jsonify({"success": True})


@app.route("/api/upload", methods=["POST"])
def upload():
    logging.info("Upload request received")
    file = request.files['image']
    matte = request.form.get("matte")
    logging.info("File: %s, Matte: %s, Form: %s", file.filename, matte, dict(request.form))

    image = Image.open(file)

    crop_x = request.form.get("crop_x")
    if crop_x is not None:
        x = int(crop_x)
        y = int(request.form["crop_y"])
        w = int(request.form["crop_width"])
        h = int(request.form["crop_height"])
        image = image.crop((x, y, x + w, y + h))

    # AI Upscale if image is smaller than target resolution
    if (image.width < TARGET_W or image.height < TARGET_H) and os.path.exists(REALESRGAN_BIN):
        try:
            logging.info("Upscaling %dx%d image with Real-ESRGAN", image.width, image.height)
            image = image.convert("RGB")
            image = upscale_pil_image(image)
            logging.info("Upscaled to %dx%d", image.width, image.height)
        except Exception as e:
            logging.warning("Real-ESRGAN upscaling failed, falling back to Lanczos: %s", e)

    image = image.resize((TARGET_W, TARGET_H), Image.LANCZOS)

    buf = io.BytesIO()
    if image.mode == "RGBA":
        image.save(buf, format="PNG", optimize=True)
        filetype = "png"
    else:
        image = image.convert("RGB")
        image.save(buf, format="JPEG", quality=95)
        filetype = "jpg"
    data = buf.getvalue()

    result = tv.art().upload(data, file_type=filetype, matte=matte)
    logging.info("Upload result: %s", result)

    content_id = result.get("content_id") if isinstance(result, dict) else None
    if content_id:
        thumb = image.copy()
        thumb.thumbnail((320, 180), Image.LANCZOS)
        thumb_buf = io.BytesIO()
        thumb.convert("RGB").save(thumb_buf, format="JPEG", quality=80)
        cache_path = os.path.join(THUMBNAIL_CACHE_DIR, content_id + ".jpg")
        with open(cache_path, "wb") as f:
            f.write(thumb_buf.getvalue())

    return jsonify({"success": True})

