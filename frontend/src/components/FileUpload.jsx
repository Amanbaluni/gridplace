import { useEffect, useMemo, useRef, useState } from "react";
import { locateArt } from "../board/model/location.js";
import { planAdditions } from "../utils/artDuplicates.js";
import { drawThumb } from "../utils/tileDrawing.js";
import { versionFor } from "../services/tileRefresh.js";
import { snapSourceFromParsed } from "../services/snapSource.js";
import { MAX_BOARD_ARTS, MAX_BOARD_PIXELS, MAX_FILE_ARTS, MAX_NAME_LENGTH } from "../board/model/limits.js";
import { splitByRoom } from "../utils/artValidation.js";
import { LoaderCircle, Upload, X } from "lucide-react";
import { Button } from "./ui/button.jsx";
import { ErrorText } from "./ui/modal.jsx";
import { cn } from "../lib/utils.js";
import { artSteadyBytes, formatMemory, projectMemory } from "../board/model/memory.js";
import { pickTracked } from "../utils/changeTracker.js";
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
    return <canvas ref={ref} className="size-10 shrink-0 rounded-chip border border-line bg-surface-2 object-contain [image-rendering:pixelated]" />;
}

// Pick or drop one or several .wplace files. The list shows what will happen to each: added, added
// under a different name, skipped as a duplicate, or unreadable. `existing` are the arts already
// on the board; `onUpload(arts)` adds the arts that are going to be added.
export default function FileUpload({ existing, home, homeRatio, imported, onPreview, onUpload, preview, initialFiles }) {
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
    const projectedAddArts = toAdd.map((item) => item.art);
    const projectedTracked = pickTracked([...existing, ...projectedAddArts]).ids;
    const projected = projectMemory(existing, projectedAddArts, undefined, projectedTracked);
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

    // Files dropped/pasted anywhere on the window (plan §4.4.1): read once on mount.
    const initialFilesRef = useRef(false);
    useEffect(() => {
        if (initialFilesRef.current || !initialFiles?.length) return;
        initialFilesRef.current = true;
        addFiles(initialFiles);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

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
        <div className="flex min-h-0 flex-1 flex-col">
            <input ref={inputRef} type="file" accept=".wplace" multiple onChange={handleChange} hidden />

            <div
                data-testid="dropzone"
                className={cn(
                    "flex shrink-0 cursor-pointer items-center gap-2.5 rounded-ctl border border-dashed border-line-strong bg-surface-2 px-3 py-2.5 text-left text-muted transition-colors hover:border-accent hover:text-ink",
                    dragOver && "border-accent text-ink",
                )}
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
                {reading ? <LoaderCircle className="size-6 shrink-0 animate-spin" aria-hidden="true" /> : <Upload className="size-6 shrink-0" />}
                <span className="grid min-w-0 gap-px leading-tight">
                    <strong className="text-[13px] font-semibold text-ink">{reading ? "Reading…" : items.length ? "Add more" : "Drop .wplace files"}</strong>
                    <small className="text-[11px] text-muted">.wplace files</small>
                </span>
            </div>

            {items.length > 0 && preview}

            {items.length > 0 && (
                <ul data-testid="upload-list" className="m-0 mt-3 grid min-h-0 flex-1 list-none content-start overflow-y-auto border-t border-line p-0 [scrollbar-gutter:stable]">
                    {items.map((item) => {
                        const result = plan.get(item.key);
                        const duplicate = result?.duplicateOf;
                        const renamed = result && !duplicate && item.name.trim() && result.finalName !== item.name.trim();
                        const skipped = Boolean(item.error || duplicate || overflow.has(item.key));
                        return (
                            <li key={item.key} data-testid="upload-row" className={cn(
                                "grid grid-cols-[40px_minmax(0,1fr)_36px] items-start gap-2.5 border-b border-line/65 px-1.5 py-2 pl-1 hover:bg-surface-2",
                                skipped && "opacity-60",
                            )}>
                                {item.art ? <Thumb art={item.art} /> : <span className="block size-10 shrink-0 rounded-chip border border-line bg-surface-2" aria-hidden="true" />}
                                <div className="grid min-w-0 flex-1 gap-1">
                                    {item.art && !duplicate ? (
                                        <input
                                            className="min-h-[34px] w-full rounded-ctl border border-line bg-surface-2 px-2 py-1.5 text-base text-ink outline-none focus:border-transparent focus:outline-2 focus:-outline-offset-1 focus:outline-focus"
                                            value={item.name}
                                            onChange={(e) => rename(item.key, e.target.value)}
                                            maxLength={MAX_NAME_LENGTH}
                                            placeholder="Name"
                                            aria-label={`Name for ${item.fileName}`}
                                            aria-invalid={!item.name.trim() || undefined}
                                            aria-describedby={!item.name.trim() ? `upload-note-${item.key}` : undefined}
                                        />
                                    ) : (
                                        <strong className="truncate text-xs font-semibold">{item.fileName}</strong>
                                    )}
                                    <small id={`upload-note-${item.key}`} className={cn("truncate text-[11px] text-muted", skipped && "text-danger-on-soft")}>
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
                                <Button
                                    type="button" variant="ghost" size="icon-lg"
                                    className="mt-0.5 size-11 sm:size-9"
                                    aria-label={`Remove ${item.fileName}`} onClick={() => remove(item.key)} disabled={uploading}
                                >
                                    <X className="size-4" />
                                </Button>
                            </li>
                        );
                    })}
                </ul>
            )}

            {(items.length > 0 || error) && (
                <div data-testid="upload-footzone" className="mt-3 shrink-0 border-t border-line pt-2.5">
                    {error && <ErrorText className="mt-0 mb-2.5">{error}</ErrorText>}
                    {items.length > 0 && toAdd.length > 0 && (
                        <div data-testid="upload-memory" className="mt-0.5 [&_.memory]:border-b-0 [&_.memory]:pb-0">
                            <MemoryMeter memory={projected} label="Memory after import" />
                            {memoryOver && (
                                <ErrorText className="upload-memory-warning mt-2.5">
                                    Adding these would use {formatMemory(projected.usedBytes)} of the {formatMemory(projected.limit)} limit — {formatMemory(projected.overBytes)} over. Remove some arts to continue.
                                </ErrorText>
                            )}
                        </div>
                    )}
                    {noSpace.size > 0 && !toAdd.length && (
                        <ErrorText className="upload-memory-warning mt-2.5">
                            There is no free space on the board for these arts. Remove some arts, or shrink arts in the free layout to make room.
                        </ErrorText>
                    )}
                    {items.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
                            <p className="m-0 min-w-0 flex-1 basis-36 text-[11px] text-muted" role="status">{summary}</p>
                            <div className="ml-auto flex items-center gap-1.5">
                                <Button type="button" variant="ghost" className="text-danger-on-soft hover:bg-danger-soft hover:text-danger-on-soft" onClick={() => setItems([])} disabled={uploading}>Clear list</Button>
                                <Button type="button" variant="default" data-testid="upload-add" aria-label={`Add ${toAdd.length}`} onClick={handleUpload} disabled={uploading || !toAdd.length || unnamed || memoryOver}>
                                    {uploading ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : `Add ${toAdd.length}`}
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
