import { useRef, useState } from "react";
import { locateArt } from "../utils/artLocation.js";
import { UploadIcon } from "./Icons.jsx";

const MAX_BYTES = 10 * 1024 * 1024;

function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function FileUpload({ onPreview, onUpload }) {
    const [selectedFile, setSelectedFile] = useState(null);
    const [art, setArt] = useState(null); // parsed art, ready to upload
    const [error, setError] = useState("");
    const [uploading, setUploading] = useState(false);
    const [name, setName] = useState("");
    const [dragOver, setDragOver] = useState(false);
    const inputRef = useRef(null);

    function reset() {
        setSelectedFile(null);
        setArt(null);
        onPreview(null);
        setName("");
    }

    function openPicker() {
        inputRef.current?.click();
    }

    // Step 1: pick file -> validate, parse, show preview
    function handleChange(e) {
        const file = e.target.files[0];
        e.target.value = "";
        if (file) handleFile(file);
    }

    function handleDrop(e) {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files[0];
        if (file && !uploading) handleFile(file);
    }

    async function handleFile(file) {
        setError("");

        if (!file.name.toLowerCase().endsWith(".wplace")) {
            reset();
            return setError("Only .wplace files are allowed.");
        }
        if (file.size > MAX_BYTES) {
            reset();
            return setError("File is too large.");
        }

        try {
            const parsed = JSON.parse(await file.text());
            const img = parsed?.image;
            const b = parsed?.bounds;
            if (
                !Number.isInteger(img?.width) ||
                !Number.isInteger(img?.height) ||
                typeof b?.north !== "number" ||
                typeof b?.west !== "number" ||
                typeof b?.south !== "number" ||
                typeof b?.east !== "number"
            ) {
                reset();
                return setError("This doesn't look like a valid .wplace file.");
            }
            let located;
            try {
                located = locateArt(parsed);
            } catch (err) {
                reset();
                return setError(err.message);
            }
            setName(located.name || "");
            setSelectedFile(file);
            setArt(located);
            onPreview(located); // preview appears
        } catch {
            reset();
            setError("Couldn't read that file.");
        }
    }

    // Step 2: Upload -> send it, then close the preview
    async function handleUpload() {
        if (!art || uploading) return;
        setError("");
        setUploading(true);
        try {
            await onUpload({ ...art, name: name.trim() }); // parent uploads and clears the preview
            setSelectedFile(null);
            setArt(null);
        } catch (err) {
            setError(err.message || "Upload failed.");
        } finally {
            setUploading(false);
        }
    }

    return (
        <div>
            <h2>Add art</h2>
            <p className="modal-lead">Pin a <code>.wplace</code> file to your board. It stays up to date with the live canvas.</p>

            <input ref={inputRef} type="file" accept=".wplace" onChange={handleChange} style={{ display: "none" }} />

            <div
                className={dragOver ? "dropzone is-over" : "dropzone"}
                role="button"
                tabIndex={0}
                onClick={openPicker}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), openPicker())}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
            >
                <UploadIcon />
                <strong>{selectedFile ? "Choose a different file" : "Drop a file here, or click to browse"}</strong>
                <small>.wplace files up to 10 MB</small>
            </div>

            {selectedFile && (
                <div>
                    <div className="file-meta">
                        <strong>{selectedFile.name}</strong>
                        <span>{formatSize(selectedFile.size)}</span>
                    </div>
                    <input
                        className="field"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        maxLength={100}
                        placeholder="Name your art"
                        aria-label="Art name"
                    />
                    <div className="row">
                        <button className="btn" onClick={reset} disabled={uploading}>Clear</button>
                        <button className="btn primary" onClick={handleUpload} disabled={uploading || !name.trim()}>
                            {uploading ? "Adding..." : "Add to board"}
                        </button>
                    </div>
                </div>
            )}

            {error && <p className="error" role="alert">{error}</p>}
        </div>
    );
}
