# AI-Integration: Bildgenerierung & Upscaling

Integrationsplan basierend auf [jonwomack/samsung-frame-tv-art](https://github.com/jonwomack/samsung-frame-tv-art).

## Ziel

Zwei neue AI-Features in tvart integrieren:

1. **AI Image Generation** -- Text-Prompt eingeben, Bild wird generiert und auf den TV hochgeladen
2. **AI Upscaling** -- Kleine Bilder werden vor dem Resize mit Super-Resolution hochskaliert (schärfere Ergebnisse als reines Lanczos)

---

## Feature 1: AI Image Generation (OpenAI gpt-image-1)

### Konzept

User gibt einen Text-Prompt ein, OpenAI generiert ein Bild bei 1536x1024 (3:2, nächstes Landscape-Format zu 16:9), das wird auf 3840x2160 skaliert und an den TV gesendet.

### API-Details

| Parameter | Wert |
|---|---|
| Modell | `gpt-image-1` |
| Aufloesung | `1536x1024` (Landscape) |
| Quality | `medium` (Standard) oder `high` (auf Wunsch) |
| Output | Base64-encoded PNG via `b64_json` |
| Kosten | ~$0.06/Bild (medium), ~$0.25/Bild (high) |

### Backend-Aenderungen (`app.py`)

Neuer Endpoint `POST /api/generate`:

```python
import base64
from openai import OpenAI

openai_client = OpenAI()  # liest OPENAI_API_KEY aus Env

@app.route("/api/generate", methods=["POST"])
def generate():
    prompt = request.json.get("prompt")
    quality = request.json.get("quality", "medium")
    matte = request.json.get("matte", "none")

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

    # Resize auf 4K
    image = image.resize((3840, 2160), Image.LANCZOS)

    buf = io.BytesIO()
    image.convert("RGB").save(buf, format="JPEG", quality=95)
    data = buf.getvalue()

    tv.art().upload(data, file_type="jpg", matte=matte)

    return jsonify({"success": True})
```

### Frontend-Aenderungen (`src/index.js`)

Neue `ArtworkGenerate`-Komponente:

- Textfeld fuer den Prompt
- Dropdown fuer Quality (`medium`/`high`)
- Dropdown fuer Matte (gleiche Liste wie beim Upload)
- "Generate"-Button
- Loading-State mit Spinner (Generierung dauert 10-30 Sekunden)

```jsx
function ArtworkGenerate({ matteList, onGenerated }) {
  const [prompt, setPrompt] = useState('');
  const [quality, setQuality] = useState('medium');
  const [generating, setGenerating] = useState(false);

  const handleGenerate = () => {
    if (!prompt.trim()) return;
    const matte = document.getElementById('gen-matte-select').value;
    setGenerating(true);
    fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, quality, matte }),
    })
      .then(res => {
        if (!res.ok) return res.text().then(b => { throw new Error(b.substring(0, 200)); });
        return res.json();
      })
      .then(() => { setPrompt(''); onGenerated(); })
      .catch(err => alert('Generation failed: ' + err.message))
      .finally(() => setGenerating(false));
  };

  return (
    <div class="artwork-generate">
      <textarea
        placeholder="Describe the artwork you want to generate..."
        value={prompt}
        onInput={e => setPrompt(e.target.value)}
        rows={3}
      />
      <div class="generate-controls">
        <select value={quality} onChange={e => setQuality(e.target.value)}>
          <option value="medium">Medium Quality (~$0.06)</option>
          <option value="high">High Quality (~$0.25)</option>
        </select>
        <select id="gen-matte-select">
          {matteList.map(m => <option value={m}>{m}</option>)}
        </select>
        <button onClick={handleGenerate} disabled={generating || !prompt.trim()}>
          {generating ? 'Generating...' : 'Generate'}
        </button>
      </div>
    </div>
  );
}
```

Einbindung in `App`:

```jsx
<ArtworkGenerate matteList={matteList} onGenerated={fetchData} />
```

### Dependencies

| Datei | Aenderung |
|---|---|
| `requirements.txt` | `openai>=1.75.0` hinzufuegen |
| `Dockerfile` | `OPENAI_API_KEY` als Env-Variable dokumentieren |
| `docker run` | `-e OPENAI_API_KEY=sk-...` beim Start mitgeben |

---

## Feature 2: AI Upscaling (Real-ESRGAN)

### Konzept

Wenn ein hochgeladenes Bild kleiner als 3840x2160 ist, wird es vor dem finalen Resize mit Real-ESRGAN 4x hochskaliert. Das ergibt deutlich schaerfere Ergebnisse als direktes Lanczos-Upscaling.

Pipeline: Originalbild -> Crop -> AI-Upscale 4x (falls noetig) -> Lanczos-Downsample auf 3840x2160

### Technologie-Wahl

| Kriterium | Option A: ncnn-Binary | Option B: PyTorch |
|---|---|---|
| Package | `realesrgan-ncnn-vulkan` (C++ CLI) | `ai-forever/Real-ESRGAN` (pip) |
| Docker Image +Groesse | **~50MB** | ~500MB |
| CPU-Performance | **Schneller** (optimiertes C++) | Langsamer |
| GPU noetig? | Nein (`-g -1` fuer CPU-Modus) | Nein |
| Integration | `subprocess.run()` + Temp-Files | `model.predict(pil_image)` direkt |
| Custom Models (.pth) | Braucht Konvertierung zu .bin/.param | Direkt ladbar |

**EMPFOHLEN: Option A (`realesrgan-ncnn-vulkan`)** -- 10x kleiner, schneller auf CPU, kein PyTorch noetig.

### Verfuegbare Modelle

| Modell | Verwendung | Qualitaet |
|---|---|---|
| **`realesrgan-x4plus`** | **Fotos (Standard, empfohlen)** | Beste fuer Fotos |
| `realesrnet-x4plus` | Fotos (schneller, etwas weniger Qualitaet) | Gut |
| `realesrgan-x4plus-anime` | Anime/Illustration | Beste fuer Anime |

Hinweis: Das `ultrasharp-4x` Modell aus Upscayl ist ein Community-Modell und nicht im Standard-Paket enthalten. `realesrgan-x4plus` liefert vergleichbare Qualitaet fuer Fotos.

### Backend-Aenderungen (`app.py`)

```python
import subprocess
import tempfile

REALESRGAN_BIN = "/opt/realesrgan/realesrgan-ncnn-vulkan"
TARGET_W, TARGET_H = 3840, 2160

def upscale_pil_image(image, scale=4):
    """PIL Image mit Real-ESRGAN hochskalieren, gibt PIL Image zurueck."""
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
            "-g", "-1",         # CPU-Modus, kein GPU
            "-f", "png",
        ], check=True, capture_output=True, timeout=300)

        result = Image.open(tmp_out_path)
        result.load()
        return result
    finally:
        os.unlink(tmp_in_path)
        if os.path.exists(tmp_out_path):
            os.unlink(tmp_out_path)

@app.route("/api/upload", methods=["POST"])
def upload():
    file = request.files['image']
    matte = request.form.get("matte")
    image = Image.open(file)

    # Crop (wenn Koordinaten vorhanden)
    crop_x = request.form.get("crop_x")
    if crop_x is not None:
        x, y = int(crop_x), int(request.form["crop_y"])
        w, h = int(request.form["crop_width"]), int(request.form["crop_height"])
        image = image.crop((x, y, x + w, y + h))

    # AI Upscale falls Bild kleiner als Zielaufloesung
    if image.width < TARGET_W or image.height < TARGET_H:
        image = image.convert("RGB")
        image = upscale_pil_image(image)

    # Finaler Resize auf exakt 4K
    image = image.resize((TARGET_W, TARGET_H), Image.LANCZOS)

    # Speichern und Upload
    buf = io.BytesIO()
    image.convert("RGB").save(buf, format="JPEG", quality=95)
    tv.art().upload(buf.getvalue(), file_type="jpg", matte=matte)

    return jsonify({"success": True})
```

### Frontend-Aenderungen

Keine zusaetzlichen UI-Aenderungen noetig -- das Upscaling passiert automatisch im Backend wenn das Bild zu klein ist. Optional: Info-Text im Upload-Bereich: "Kleine Bilder werden automatisch mit AI hochskaliert."

### Dockerfile-Aenderungen

```dockerfile
FROM python:3-slim
WORKDIR /app

# System-Dependencies
RUN apt-get update && apt-get install -y \
    libjpeg-dev zlib1g-dev \
    libvulkan1 libgomp1 \
    wget unzip \
    && rm -rf /var/lib/apt/lists/*

# Real-ESRGAN ncnn Binary + Modelle installieren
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
```

### Docker Image Groesse

| Komponente | Groesse |
|---|---|
| Basis (python:3-slim + pip deps) | ~250MB |
| realesrgan-ncnn-vulkan Binary | ~15MB |
| Modelle (realesrgan-x4plus etc.) | ~30MB |
| libvulkan1 + libgomp1 | ~2MB |
| **Gesamt geschaetzt** | **~300MB** (vs. aktuell ~250MB) |

### Performance auf CPU

| Bildgroesse Input | Upscale-Dauer (CPU) |
|---|---|
| 512x512 | ~10-20 Sekunden |
| 1024x768 | ~30-60 Sekunden |
| 1920x1080 | ~2-3 Minuten |

Hinweis: Upscaling wird nur bei Bildern ausgeloest die kleiner als 3840x2160 sind. Bilder die bereits gross genug sind, werden nur mit Lanczos resized (sofort).

---

## Alternative: PyTorch-basiertes Upscaling

Falls spaeter Custom-Modelle (z.B. 4x-UltraSharp als `.pth`) geladen werden sollen, kann alternativ das `ai-forever/Real-ESRGAN` Python-Package verwendet werden:

```python
import torch
from RealESRGAN import RealESRGAN

device = torch.device('cpu')
model = RealESRGAN(device, scale=4)
model.load_weights('weights/RealESRGAN_x4.pth', download=True)

image = Image.open('input.jpg').convert('RGB')
sr_image = model.predict(image)  # PIL Image rein, PIL Image raus
```

Dependencies: `pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu` + `pip install git+https://github.com/ai-forever/Real-ESRGAN.git`. Fuegt ~500MB zum Docker Image hinzu.

---

## Zusammenfassung der Aenderungen

### Dateien

| Datei | Aenderung |
|---|---|
| `app.py` | + OpenAI generate Endpoint, + Real-ESRGAN Upscaling im Upload |
| `src/index.js` | + `ArtworkGenerate` Komponente |
| `src/style.css` | + Styles fuer Generate-Bereich |
| `requirements.txt` | + `openai>=1.75.0` |
| `Dockerfile` | + realesrgan-ncnn-vulkan Binary/Modelle, + libvulkan1 |

### Umgebungsvariablen

| Variable | Beschreibung |
|---|---|
| `OPENAI_API_KEY` | OpenAI API Key (erforderlich fuer Generierung) |
| `TV_IP` | Samsung TV IP (bereits vorhanden) |

### Docker Run (nach Integration)

```bash
docker run -d --name tvart \
  -p 8002:8080 \
  -e TV_IP=192.168.1.55 \
  -e OPENAI_API_KEY=sk-... \
  -v ./data:/app/data \
  tvart
```

---

## Implementierungsreihenfolge

1. **AI Generation** (geringerer Aufwand, sofort nutzbar)
   - `openai` Package hinzufuegen
   - `/api/generate` Endpoint
   - Frontend-Komponente
   - Testen

2. **AI Upscaling** (mittlerer Aufwand)
   - realesrgan-ncnn-vulkan Binary im Dockerfile
   - `upscale_pil_image()` Helper-Funktion
   - Upload-Endpoint erweitern
   - Testen mit kleinen und grossen Bildern

---

## Offene Punkte

- **Rate Limiting**: OpenAI erlaubt je nach Tier 6-25 Requests/Minute. Bei Bedarf Queueing einbauen.
- **Upscaling-Dauer**: Real-ESRGAN auf CPU dauert bei grossen Bildern 30-60+ Sekunden. Evtl. Progress-Feedback oder async Processing.
- **Kosten-Tracking**: Optional OpenAI-Kosten im Frontend anzeigen.
- **Aspect Ratio bei Generation**: gpt-image-1 generiert 3:2 (1536x1024), TV braucht 16:9 (3840x2160). Der Resize streckt leicht -- alternativ koennte man das generierte Bild croppen (oben/unten abschneiden) statt strecken.
