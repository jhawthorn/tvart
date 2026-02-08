import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import Cropper from 'cropperjs';
import 'cropperjs/dist/cropper.css';
import './style';

function Artwork(props) {
  const {artwork, onSelect, onDelete} = props;

  let classNames = "artwork";
  if (artwork.selected) {
    classNames += " artwork-selected";
  }

  return (
    <div className={classNames}>
      <div className="artwork-image">
        <div className="artwork-selected-icon">✅</div>
        <img src={`api/preview/${props.artwork.content_id}.jpg`} />
      </div>
      <div className="artwork-info">
        date: { artwork.image_date }<br/>
        matte: { artwork.matte_id }<br/>
        {/*portrait matte: { artwork.portrait_matte_id }<br/>*/}
        size: { artwork.width } x { artwork.height }<br/>
      </div>
      <div className="artwork-actions">
        <button onClick={onSelect}>select</button>
        <button onClick={onDelete}>delete</button>
      </div>
    </div>
  );
}

function ArtworkUpload(props) {
  const {matteList, onUploaded} = props;
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [uploading, setUploading] = useState(false);
  const imgRef = useRef(null);
  const cropperRef = useRef(null);

  const handleFileChange = (e) => {
    const selected = e.target.files[0];
    if (!selected) return;
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
  };

  useEffect(() => {
    if (previewUrl && imgRef.current) {
      if (cropperRef.current) {
        cropperRef.current.destroy();
      }
      cropperRef.current = new Cropper(imgRef.current, {
        aspectRatio: 16 / 9,
        viewMode: 1,
      });
    }
    return () => {
      if (cropperRef.current) {
        cropperRef.current.destroy();
        cropperRef.current = null;
      }
    };
  }, [previewUrl]);

  const handleCancel = () => {
    if (cropperRef.current) {
      cropperRef.current.destroy();
      cropperRef.current = null;
    }
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setFile(null);
    setPreviewUrl(null);
  };

  const handleUpload = () => {
    if (!file || !cropperRef.current) return;

    const cropData = cropperRef.current.getData(true);
    const matte = document.getElementById('matte-select').value;

    const formData = new FormData();
    formData.append('image', file);
    formData.append('matte', matte);
    formData.append('crop_x', Math.round(cropData.x));
    formData.append('crop_y', Math.round(cropData.y));
    formData.append('crop_width', Math.round(cropData.width));
    formData.append('crop_height', Math.round(cropData.height));

    setUploading(true);
    fetch('/api/upload', {
      method: 'POST',
      body: formData,
    })
      .then((res) => {
        if (!res.ok) {
          return res.text().then((body) => {
            throw new Error(res.status + ': ' + body.substring(0, 200));
          });
        }
        return res.json();
      })
      .then(() => {
        handleCancel();
        onUploaded();
      })
      .catch((err) => {
        alert('Upload failed: ' + err.message);
      })
      .finally(() => {
        setUploading(false);
      });
  };

  return (
    <div class="artwork-upload">
      {!previewUrl && (
        <div class="upload-select">
          <input type="file" accept="image/*" onChange={handleFileChange} />
        </div>
      )}
      {previewUrl && (
        <div class="crop-container">
          <div class="crop-preview">
            <img ref={imgRef} src={previewUrl} />
          </div>
          <div class="crop-controls">
            <select id="matte-select" name="matte">
              {matteList.map((matte) => (
                <option value={matte}>{matte}</option>
              ))}
            </select>
            <button onClick={handleUpload} disabled={uploading}>
              {uploading ? 'Uploading...' : 'Upload'}
            </button>
            <button onClick={handleCancel} disabled={uploading}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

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

export default function App() {
  const [artworks, setArtworks] = useState([]);
  const [matteList, setMatteList] = useState([]);

  const fetchData = () => {
    fetch("/api/available.json")
      .then(response => {
        return response.json()
      })
      .then(data => {
        console.log("setting")
        setArtworks(data["available"])
        setMatteList(data["matte_list"])
      })
  };

  useEffect(() => {
    fetchData()
  }, []);

  const selectArtwork = (artwork) => {
    fetch(`/api/select/${artwork.content_id}`, {
      method: 'POST',
    }).then(() => fetchData())
  };

  const deleteArtwork = (artwork) => {
    if (confirm("are you sure you want to delete this artwork?")) {
      fetch(`/api/delete/${artwork.content_id}`, {
        method: 'POST',
      }).then(() => fetchData())
    }
  };

  return (
    <div>

    <div className="header">
      <button onClick={fetchData}>↻</button>
    </div>

    <h1>TV ART!</h1>

    <ArtworkUpload matteList={matteList} onUploaded={fetchData} />
    <ArtworkGenerate matteList={matteList} onGenerated={fetchData} />

    <div className="artwork-list">
        {artworks.map((artwork, i) =>
          <Artwork
          artwork={artwork}
          onSelect={() => selectArtwork(artwork)}
          onDelete={() => deleteArtwork(artwork)}
          key={i}
          />)}
    </div>

    </div>
  );
}
