import { useEffect, useMemo, useRef, useState } from "react";
import { locateArt } from "../board/model/location.js";
import { planAdditions } from "../utils/artDuplicates.js";
import { drawThumb } from "../utils/tileDrawing.js";
import { versionFor } from "../services/tileRefresh.js";
import { snapSourceFromParsed } from "../services/snapSource.js";
import { MAX_BOARD_ARTS, MAX_BOARD_PIXELS, MAX_FILE_ARTS, MAX_NAME_LENGTH } from "../board/model/limits.js";
import { splitByRoom } from "../utils/artValidation.js";
import { CloseIcon, UploadIcon } from "./Icons.jsx";
import { artSteadyBytes, formatMemory, projectMemory } from "../board/model/memory.js";
import { computeRects, saneRatio } from "../board/model/layout/trees.js";
import { insertAll } from "../board/model/layout/packing.js";
import MemoryMeter from "./MemoryMeter.jsx";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = MAX_FILE_ARTS;

function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

let nextKey = 1;

// Reads one .wplace file. Always resolves to a row: { key, fileName, size, art, name, error, snapSource }.
// snapSource (the embedded template image + settings) is transient: it feeds the
// post-commit snap queue and is never part of the persisted art object.
async function readFile(file) {
    const row = { key: nextKey++, fileName: file.name, size: file.size, art: null, name: "", error: "" };
    if (!file.name.toLowerCase().endsWith(".wplace")) return { ...row, error: "Only .wplace files are allowed." };
    if (file.size > MAX_BYTES) return { ...row, error: "File is too large." };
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
            return { ...row, error: "This doesn't look like a valid .wplace file." };
        }
        let located;
        try {
            located = locateArt(parsed);
        } catch (err) {
            return { ...row, error: err.message };
        }
        const fallback = file.name.replace(/\.wplace$/i, "").slice(0, MAX_NAME_LENGTH);
        return { ...row, art: located, name: located.name || fallback, snapSource: snapSourceFromParsed(parsed, file) };
    } catch {
        return { ...row, error: "Couldn't read that file." };
    }
}

// an art from a backup, as a row of the list
const importedRow = (art) => ({ key: nextKey++, fileName: art.name, size: null, art, name: art.name, error: "" });

// a small picture of the art in the list of files
function Thumb({ art }) {
    const ref = useRef(null);
    useEffect(() => {
        // An art from a backup already has an id, so its slot is known: the list then shows the same
        // picture as the board instead of a second, unversioned copy of the same tile.
        if (ref.current) drawThumb(ref.current, art, art._id ? versionFor(art._id) : "");
    }, [art]);
    return <canvas ref={ref} className="upload-thumb" />;
}

// Pick or drop one or several .wplace files. The list shows what will happen to each: added, added
// under a different name, skipped as a duplicate, or unreadable. `existing` are the arts already
// on the board; `onUpload(arts)` adds the arts that are going to be added.
export default function FileUpload({ existing, home, homeRatio, imported, onPreview, onUpload, preview }) {
    const [items, setItems] = useState(() => (imported ?? []).map(importedRow));
    const [error, setError] = useState("");
    const [uploading, setUploading] = useState(false);
    const [reading, setReading] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const inputRef = useRef(null);

    const withArt = items.filter((item) => item.art);

    // what adding would do to each readable file (duplicates are found against the board and earlier files)
    const plan = useMemo(() => {
        const results = planAdditions(existing, withArt.map((item) => ({ ...item.art, name: item.name.trim() || item.fileName })));
        return new Map(withArt.map((item, i) => [item.key, results[i]]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [existing, items]);

    // only what the board has room for (arts and pixels); taking one off the list lets the next one in
    const candidates = withArt.filter((item) => !plan.get(item.key).duplicateOf);
    const { fits, overflow: tooMany } = splitByRoom(existing, candidates.map((item) => item.art));
    const roomOk = fits.map((i) => candidates[i]);
    // Spatial room in the locked free layout: each art must fit an existing gap at (shrunk
    // towards) the minimum, existing arts never move. Simulated in list order against the
    // saved layout — the same check planBoardAdditions re-runs at commit. Skipped when the
    // board has no layout yet (first pack / backup restore onto an empty board).
    const spatialPlaced = useMemo(() => {
        if (!home) return null;
        const W = saneRatio(homeRatio);
        const rects = computeRects(home);
        if (!rects.size) return null;
        const boxes = new Map([...rects].map(([id, r]) => [id, { x: r.x * W, y: r.y, w: r.w * W, h: r.h }]));
        return insertAll(boxes, roomOk.map((item) => ({ id: `k${item.key}`, aspect: item.art.width / item.art.height })), W).placed;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [home, homeRatio, existing, items]);
    const noSpace = new Set(spatialPlaced ? roomOk.filter((item) => !spatialPlaced.has(`k${item.key}`)).map((item) => item.key) : []);
    const toAdd = roomOk.filter((item) => !noSpace.has(item.key));
    const overflow = new Set([...tooMany.map((i) => candidates[i].key), ...noSpace]);
    const duplicates = withArt.length - candidates.length;
    const unreadable = items.length - withArt.length;
    const unnamed = toAdd.some((item) => !item.name.trim());
    // The projected whole-app memory if exactly the arts that would be added went in. Derived from
    // the current list every render, so removing a row recomputes (and can unlock Add) at once.
    const projected = projectMemory(existing, toAdd.map((item) => item.art));
    const memoryOver = projected.usedBytes > projected.limit;
    const toAddKeys = new Set(toAdd.map((item) => item.key));

    // with a single file the big preview is shown, like before
    useEffect(() => {
        onPreview(items.length === 1 ? items[0].art : null);
    }, [items, onPreview]);

    async function addFiles(fileList) {
        const files = [...fileList];
        if (!files.length || uploading) return;
        setError("");
        const free = Math.max(0, MAX_FILES - items.length);
        if (files.length > free) setError(`Up to ${MAX_FILES} files at a time.`);
        setReading(true);
        const rows = await Promise.all(files.slice(0, free).map(readFile));
        setReading(false);
        setItems((current) => [...current, ...rows]);
    }

    function handleChange(e) {
        const files = e.target.files;
        addFiles(files).finally(() => { e.target.value = ""; });
    }

    function handleDrop(e) {
        e.preventDefault();
        setDragOver(false);
        addFiles(e.dataTransfer.files);
    }

    const rename = (key, name) => setItems((current) => current.map((item) => (item.key === key ? { ...item, name } : item)));
    const remove = (key) => setItems((current) => current.filter((item) => item.key !== key));

    async function handleUpload() {
        if (!toAdd.length || uploading || memoryOver) return;
        setError("");
        setUploading(true);
        try {
            const done = await onUpload(toAdd.map((item) => ({
                art: { ...item.art, name: item.name.trim() },
                snapSource: item.snapSource ?? null,
            })));
            if (!done) setUploading(false);
        } catch (err) {
            setError(err.message || "Upload failed.");
            setUploading(false);
        }
    }

    const summary = [
        `${toAdd.length} added`,
        duplicates && `${duplicates} already on the board`,
        unreadable && `${unreadable} unreadable`,
        tooMany.length && `${tooMany.length} won't fit (board limit: ${MAX_BOARD_ARTS} arts or ${MAX_BOARD_PIXELS / 1e6}M pixels)`,
        noSpace.size && `${noSpace.size} won't fit (no free space on the board)`,
    ].filter(Boolean).join(", ");

    return (
        <div className="upload-flow">
            <input ref={inputRef} type="file" accept=".wplace" multiple onChange={handleChange} hidden />

            <div
                className={dragOver ? "dropzone is-over" : "dropzone"}
                role="button"
                tabIndex={0}
                aria-busy={reading || undefined}
                aria-label={dragOver ? "Release to add .wplace files" : "Add .wplace files"}
                onClick={() => inputRef.current?.click()}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), inputRef.current?.click())}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
            >
                {reading ? <span className="spinner" aria-hidden="true" /> : <UploadIcon />}
                <span className="dz-text">
                    <strong>{reading ? "Reading…" : items.length ? "Add more" : "Drop .wplace files"}</strong>
                    <small>.wplace files</small>
                </span>
            </div>

            {items.length > 0 && preview}

            {items.length > 0 && (
                <>
                    <ul className="upload-list modal-scroll">
                        {items.map((item) => {
                            const result = plan.get(item.key);
                            const duplicate = result?.duplicateOf;
                            const renamed = result && !duplicate && item.name.trim() && result.finalName !== item.name.trim();
                            return (
                                <li key={item.key} className={item.error || duplicate || overflow.has(item.key) ? "upload-row is-skipped" : "upload-row"}>
                                    {item.art ? <Thumb art={item.art} /> : <span className="upload-thumb" aria-hidden="true" />}
                                    <div className="upload-main">
                                        {item.art && !duplicate ? (
                                            <input
                                                className="field"
                                                value={item.name}
                                                onChange={(e) => rename(item.key, e.target.value)}
                                                maxLength={MAX_NAME_LENGTH}
                                                placeholder="Name"
                                                aria-label={`Name for ${item.fileName}`}
                                                aria-invalid={!item.name.trim() || undefined}
                                                aria-describedby={!item.name.trim() ? `upload-note-${item.key}` : undefined}
                                            />
                                        ) : (
                                            <strong className="upload-name">{item.fileName}</strong>
                                        )}
                                        <small id={`upload-note-${item.key}`}>
                                            {!item.name.trim() && item.art && !duplicate && !item.error
                                                ? "A name is required"
                                                : item.error
                                                ? item.error
                                                : duplicate
                                                    ? `Already on the board as "${duplicate}"`
                                                    : noSpace.has(item.key)
                                                        ? "No space on the board"
                                                        : overflow.has(item.key)
                                                        ? "Board is full"
                                                        : `${item.size === null ? `${item.art.width} × ${item.art.height}` : formatSize(item.size)}${renamed ? ` · added as "${result.finalName}"` : ""}${toAddKeys.has(item.key) ? ` · ${formatMemory(artSteadyBytes(item.art))}` : ""}`}
                                        </small>
                                    </div>
                                    <button className="icon-btn" aria-label={`Remove ${item.fileName}`} onClick={() => remove(item.key)} disabled={uploading}>
                                        <CloseIcon />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </>
            )}

            {(items.length > 0 || error) && (
                <div className="upload-footzone">
                    {error && <p className="error upload-error" role="alert">{error}</p>}
                    {items.length > 0 && toAdd.length > 0 && (
                        <div className="upload-memory">
                            <MemoryMeter memory={projected} label="Memory after import" />
                            {memoryOver && (
                                <p className="error upload-memory-warning" role="alert">
                                    Adding these would use {formatMemory(projected.usedBytes)} of the {formatMemory(projected.limit)} limit — {formatMemory(projected.overBytes)} over. Remove some arts to continue.
                                </p>
                            )}
                        </div>
                    )}
                    {noSpace.size > 0 && !toAdd.length && (
                        <p className="error upload-memory-warning" role="alert">
                            There is no free space on the board for these arts. Remove some arts, or shrink arts in the free layout to make room.
                        </p>
                    )}
                    {items.length > 0 && (
                        <div className="upload-foot">
                            <p className="upload-summary" role="status">{summary}</p>
                            <div className="upload-actions">
                                <button className="btn danger quiet" onClick={() => setItems([])} disabled={uploading}>Clear list</button>
                                <button className="btn primary" aria-label={`Add ${toAdd.length}`} onClick={handleUpload} disabled={uploading || !toAdd.length || unnamed || memoryOver}>
                                    {uploading ? <span className="spinner" aria-hidden="true" /> : `Add ${toAdd.length}`}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}