import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import Cropper from 'cropperjs';
import 'cropperjs/dist/cropper.css';
import './style';

// ── Icons (inline SVG) ────────────────────

const IconUpload = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);

const IconSparkles = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z" />
  </svg>
);

const IconRefresh = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 11-2.12-9.36L23 10" />
  </svg>
);

// ── Confirm Dialog ────────────────────────

function ConfirmDialog({ title, message, onConfirm, onCancel }) {
  return (
    <div class="dialog-overlay" onClick={onCancel}>
      <div class="dialog-box" onClick={e => e.stopPropagation()}>
        <div class="dialog-title">{title}</div>
        <div class="dialog-message">{message}</div>
        <div class="dialog-actions">
          <button class="btn-secondary" onClick={onCancel}>Cancel</button>
          <button class="btn-danger" onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </div>
  );
}

// ── Artwork Card ──────────────────────────

function ArtworkCard({ artwork, onSelect, onDelete }) {
  return (
    <div class={`artwork-card${artwork.selected ? ' is-selected' : ''}`}>
      <div class="artwork-card-image">
        {artwork.selected && <div class="artwork-card-badge">Active</div>}
        <img src={`api/preview/${artwork.content_id}.jpg`} alt="Artwork" loading="lazy" />
      </div>
      <div class="artwork-card-footer">
        <div class="artwork-card-meta">
          <span class="artwork-card-date">{artwork.image_date}</span>
          <span class="artwork-card-details">
            {artwork.width} x {artwork.height} &middot; {artwork.matte_id}
          </span>
        </div>
        <div class="artwork-card-actions">
          <button class="btn-card btn-card-select" onClick={onSelect}>Select</button>
          <button class="btn-card btn-card-delete" onClick={onDelete}>Delete</button>
        </div>
      </div>
    </div>
  );
}

// ── Upload Panel ──────────────────────────

function UploadPanel({ matteList, onUploaded }) {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [matte, setMatte] = useState('');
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
        autoCropArea: 1,
      });
    }
    return () => {
      if (cropperRef.current) {
        cropperRef.current.destroy();
        cropperRef.current = null;
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    if (matteList.length > 0 && !matte) {
      setMatte(matteList[0]);
    }
  }, [matteList]);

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
    <div>
      {!previewUrl && (
        <div class="upload-dropzone">
          <input type="file" accept="image/*" onChange={handleFileChange} />
          <svg class="upload-dropzone-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          <div class="upload-dropzone-text">
            <strong>Choose an image</strong> or drag it here
          </div>
          <div class="upload-dropzone-hint">JPEG, PNG &middot; Will be cropped to 16:9 and upscaled to 4K</div>
        </div>
      )}
      {previewUrl && (
        <div class="crop-container">
          <div class="crop-preview">
            <img ref={imgRef} src={previewUrl} />
          </div>
          <div class="crop-controls">
            <select value={matte} onChange={e => setMatte(e.target.value)}>
              {matteList.map((m) => (
                <option value={m} key={m}>{m}</option>
              ))}
            </select>
            <button class="btn-primary" onClick={handleUpload} disabled={uploading}>
              {uploading ? (<span><span class="spinner" />Uploading...</span>) : 'Upload'}
            </button>
            <button class="btn-secondary" onClick={handleCancel} disabled={uploading}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Generate Panel ────────────────────────

function GeneratePanel({ matteList, onGenerated }) {
  const [prompt, setPrompt] = useState('');
  const [quality, setQuality] = useState('medium');
  const [matte, setMatte] = useState('');
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (matteList.length > 0 && !matte) {
      setMatte(matteList[0]);
    }
  }, [matteList]);

  const handleGenerate = () => {
    if (!prompt.trim()) return;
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

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      handleGenerate();
    }
  };

  return (
    <div class="generate-form">
      <textarea
        placeholder="Describe the artwork you want to generate..."
        value={prompt}
        onInput={e => setPrompt(e.target.value)}
        onKeyDown={handleKeyDown}
        rows={3}
      />
      <div class="generate-controls">
        <select value={quality} onChange={e => setQuality(e.target.value)}>
          <option value="medium">Medium (~$0.06)</option>
          <option value="high">High (~$0.25)</option>
        </select>
        <select value={matte} onChange={e => setMatte(e.target.value)}>
          {matteList.map(m => <option value={m} key={m}>{m}</option>)}
        </select>
        <button class="btn-primary" onClick={handleGenerate} disabled={generating || !prompt.trim()}>
          {generating ? (<span><span class="spinner" />Generating...</span>) : 'Generate'}
        </button>
      </div>
    </div>
  );
}

// ── App ───────────────────────────────────

export default function App() {
  const [artworks, setArtworks] = useState([]);
  const [matteList, setMatteList] = useState([]);
  const [activeTab, setActiveTab] = useState('upload');
  const [deleteTarget, setDeleteTarget] = useState(null);

  const fetchData = () => {
    fetch("/api/available.json")
      .then(response => response.json())
      .then(data => {
        setArtworks(data["available"]);
        setMatteList(data["matte_list"]);
      });
  };

  useEffect(() => {
    fetchData();
  }, []);

  const selectArtwork = (artwork) => {
    fetch(`/api/select/${artwork.content_id}`, {
      method: 'POST',
    }).then(() => fetchData());
  };

  const deleteArtwork = (artwork) => {
    setDeleteTarget(artwork);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    fetch(`/api/delete/${deleteTarget.content_id}`, {
      method: 'POST',
    }).then(() => {
      setDeleteTarget(null);
      fetchData();
    });
  };

  return (
    <div class="app">

      {/* Header */}
      <header class="app-header">
        <h1 class="app-title">TV <span>Art</span></h1>
        <button class="btn-refresh" onClick={fetchData}>
          <IconRefresh />
          Refresh
        </button>
      </header>

      {/* Action Panel: Upload + Generate */}
      <div class="action-panel animate-in">
        <div class="action-tabs">
          <button
            class={`action-tab${activeTab === 'upload' ? ' active' : ''}`}
            onClick={() => setActiveTab('upload')}
          >
            <IconUpload />
            Upload Image
          </button>
          <button
            class={`action-tab${activeTab === 'generate' ? ' active' : ''}`}
            onClick={() => setActiveTab('generate')}
          >
            <IconSparkles />
            Generate with AI
          </button>
        </div>
        <div class="action-content">
          {activeTab === 'upload' && (
            <UploadPanel matteList={matteList} onUploaded={fetchData} />
          )}
          {activeTab === 'generate' && (
            <GeneratePanel matteList={matteList} onGenerated={fetchData} />
          )}
        </div>
      </div>

      {/* Gallery */}
      <div class="animate-in" style={{ animationDelay: '100ms' }}>
        <div class="gallery-header">
          <h2 class="gallery-title">Collection</h2>
          <span class="gallery-count">{artworks.length} artwork{artworks.length !== 1 ? 's' : ''}</span>
        </div>

        {artworks.length === 0 ? (
          <div class="empty-state">
            <div class="empty-state-icon">&#x1F5BC;</div>
            <div class="empty-state-text">No artworks yet. Upload an image or generate one to get started.</div>
          </div>
        ) : (
          <div class="artwork-grid">
            {artworks.map((artwork, i) => (
              <ArtworkCard
                artwork={artwork}
                onSelect={() => selectArtwork(artwork)}
                onDelete={() => deleteArtwork(artwork)}
                key={artwork.content_id || i}
                style={{ animationDelay: `${i * 50}ms` }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      {deleteTarget && (
        <ConfirmDialog
          title="Delete Artwork"
          message="Are you sure you want to remove this artwork from your TV? This action cannot be undone."
          onConfirm={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

    </div>
  );
}
