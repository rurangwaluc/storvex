import { useEffect, useRef, useState } from "react";
import { ImagePlus, Plus, Trash2, UploadCloud } from "lucide-react";
import toast from "react-hot-toast";
import "./ProductImagePicker.css";

const MAX_IMAGES = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

export default function ProductImagePicker({ files, onChange, disabled }) {
  const inputRef = useRef(null);
  const [previews, setPreviews] = useState([]);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const next = files.map((file) => ({
      id: `${file.name}:${file.size}:${file.lastModified}`,
      url: URL.createObjectURL(file),
      name: file.name,
    }));
    setPreviews(next);
    return () => next.forEach((item) => URL.revokeObjectURL(item.url));
  }, [files]);

  function addFiles(incoming) {
    if (disabled) return;
    const next = [...files];
    for (const file of Array.from(incoming || [])) {
      if (!ALLOWED.has(file.type)) {
        toast.error(`Unsupported image type: ${file.name}`);
        continue;
      }
      if (file.size > MAX_BYTES) {
        toast.error(`${file.name} exceeds 5 MB`);
        continue;
      }
      if (next.some((existing) => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified)) {
        continue;
      }
      if (next.length === MAX_IMAGES) {
        toast.error("Maximum 5 product images");
        break;
      }
      next.push(file);
    }
    onChange(next);
    if (inputRef.current) inputRef.current.value = "";
  }

  function drop(event) {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  }

  return (
    <section className="svx-p05-images-card" aria-label="Product images">
      <div className="svx-p05-images-heading">
        <h2>Product images <span>(Optional)</span></h2>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(event) => addFiles(event.target.files)}
        disabled={disabled || files.length >= MAX_IMAGES}
        aria-label="Choose product images"
      />
      <div
        className={`svx-p05-images-drop${dragging ? " is-dragging" : ""}`}
        onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
        onDrop={drop}
      >
        <UploadCloud size={34} strokeWidth={1.7} aria-hidden="true" />
        <strong>Add product images</strong>
        <p>Drag and drop images here, or browse your files</p>
        <button type="button" disabled={disabled || files.length >= MAX_IMAGES} onClick={() => inputRef.current?.click()}>
          Choose images
        </button>
        <small>JPG, PNG or WEBP · Up to 5 images (5 MB each)</small>
      </div>
      {previews.length > 0 && (
        <div className="svx-p05-images-thumbs" aria-label="Selected images">
          {previews.map((preview, index) => (
            <div className="svx-p05-images-thumb" key={preview.id}>
              <img src={preview.url} alt={`Selected product image ${index + 1}: ${preview.name}`} />
              {index === 0 && <span className="svx-p05-images-main">Main</span>}
              <button type="button" disabled={disabled} aria-label={`Remove ${preview.name}`} onClick={() => onChange(files.filter((_, i) => i !== index))}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
          {files.length < MAX_IMAGES && (
            <button type="button" className="svx-p05-images-more" disabled={disabled} aria-label="Add more images" onClick={() => inputRef.current?.click()}>
              <Plus size={22} />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
