import { createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import type { LibTVImportNode, LibTVImportResult } from "@/services/api/libtv";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position, type StoryboardData, type ViewportTransform } from "@/types/canvas";

const LIBTV_PROJECT_UUID_PATTERN = /^[a-f0-9]{32}$/i;
const LIBTV_RESOURCE_HOST = "libtv-res.liblib.art";
const LIBTV_PREVIEW_WIDTH = 960;
const LIBTV_VIDEO_PREVIEW_WIDTH = 400;

export function parseLibTVProjectUUID(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return "";
    let candidate = trimmed;
    try {
        const parsed = new URL(trimmed);
        candidate = parsed.searchParams.get("projectId") || parsed.searchParams.get("uuid") || parsed.pathname.split("/").filter(Boolean).at(-1) || "";
    } catch {
        candidate = trimmed;
    }
    return LIBTV_PROJECT_UUID_PATTERN.test(candidate) ? candidate.toLowerCase() : "";
}

export function formatLibTVBatchTime(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "未知";
    const pad = (part: number) => String(part).padStart(2, "0");
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function buildLibTVImagePreviewUrl(rawUrl: string) {
    try {
        const url = new URL(rawUrl);
        if (url.protocol !== "https:" || url.hostname !== LIBTV_RESOURCE_HOST) return rawUrl;
        if (!url.searchParams.has("x-oss-process")) {
            url.searchParams.set("x-oss-process", `image/resize,w_${LIBTV_PREVIEW_WIDTH}`);
        }
        return url.toString();
    } catch {
        return rawUrl;
    }
}

export function buildLibTVVideoPreviewUrl(rawUrl: string) {
    try {
        const url = new URL(rawUrl);
        if (url.protocol !== "https:" || url.hostname !== LIBTV_RESOURCE_HOST) return "";
        if (!url.searchParams.has("x-oss-process")) {
            url.searchParams.set("x-oss-process", `video/snapshot,t_0,f_jpg,w_${LIBTV_VIDEO_PREVIEW_WIDTH},m_fast,ar_auto`);
        }
        return url.toString();
    } catch {
        return "";
    }
}

/**
 * Restores the playable LibTV asset URL when a snapshot transform was
 * persisted as the node's content by an older importer.  The OSS transform
 * belongs only on previewContent; VideoPlayer must receive the original MP4.
 */
export function buildLibTVVideoSourceUrl(rawUrl: string) {
    try {
        const url = new URL(rawUrl);
        if (url.protocol !== "https:" || url.hostname !== LIBTV_RESOURCE_HOST) return rawUrl;
        url.searchParams.delete("x-oss-process");
        return url.toString();
    } catch {
        return rawUrl;
    }
}
const nodeTypes: Record<LibTVImportNode["type"], CanvasNodeType> = {
    image: CanvasNodeType.Image,
    video: CanvasNodeType.Video,
    text: CanvasNodeType.Text,
    frame: CanvasNodeType.Frame,
    script: CanvasNodeType.Script,
};

export type LibTVNodePlacement = { parentId: string; position?: Position };
type CanvasImportGraph = { nodes: CanvasNodeData[]; connections: CanvasConnection[] };

export function buildLibTVImportPlan(result: LibTVImportResult, current: CanvasImportGraph, viewport: ViewportTransform, viewportSize: { width: number; height: number }) {
    const existingBySource = new Map<string, CanvasNodeData>();
    const existingBatches = new Set<string>();
    for (const node of current.nodes) {
        const source = node.metadata?.importSource;
        if (source?.provider !== "libtv" || source.projectUuid !== result.projectUuid) continue;
        if (!existingBySource.has(source.nodeKey)) existingBySource.set(source.nodeKey, node);
        existingBatches.add(source.batchId);
    }
    const matches = new Map(result.nodes.map((node) => [node.id, existingBySource.get(node.metadata.nodeKey)]));
    const resolveId = (id?: string) => id && (matches.get(id)?.id || id);
    const offsets = result.nodes.flatMap((node) => {
        const existing = matches.get(node.id);
        return existing && !node.parentId ? [{ x: existing.position.x - node.x, y: existing.position.y - node.y }] : [];
    });
    const offset = offsets.length ? { x: median(offsets.map((p) => p.x)), y: median(offsets.map((p) => p.y)) } : centeredLibTVOffset(result.nodes, viewport, viewportSize);
    const incoming = new Map(result.nodes.map((node) => [node.id, node]));
    const placements = new Map<string, LibTVNodePlacement>();
    const nodes: CanvasNodeData[] = [];
    for (const node of result.nodes) {
        const existing = matches.get(node.id);
        const parentId = resolveId(node.parentId) || undefined;
        const position = { x: node.x + offset.x, y: node.y + offset.y };
        if (!existing) {
            nodes.push(buildLibTVCanvasNode(node, position, parentId, resolveId));
        } else if (parentId && !existing.parentId) {
            const frame = node.parentId && incoming.get(node.parentId);
            // Older imports placed children as if their LibTV coordinates were absolute.
            const legacyPosition = frame && Math.abs(existing.position.x - (position.x - frame.x)) <= 1 && Math.abs(existing.position.y - (position.y - frame.y)) <= 1;
            placements.set(existing.id, { parentId, position: legacyPosition ? position : undefined });
        }
    }
    const existingEdgeIds = new Set(current.connections.map((edge) => edge.id));
    const existingPrefixes = Array.from(existingBatches, (batch) => `libtv-${batch}-`);
    const prefix = `libtv-${result.batchId}-`;
    const connections = result.connections.flatMap((edge) => {
        const sourceId = edge.id.startsWith(prefix) ? edge.id.slice(prefix.length) : edge.id;
        if (existingEdgeIds.has(edge.id) || existingPrefixes.some((oldPrefix) => existingEdgeIds.has(oldPrefix + sourceId))) return [];
        return [{ ...edge, fromNodeId: resolveId(edge.fromNodeId) || edge.fromNodeId, toNodeId: resolveId(edge.toNodeId) || edge.toNodeId }];
    });
    return { nodes, connections, placements, reusedCount: result.nodes.length - nodes.length };
}

function median(values: number[]) {
    values.sort((a, b) => a - b);
    return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

function centeredLibTVOffset(nodes: LibTVImportNode[], viewport: ViewportTransform, size: { width: number; height: number }) {
    if (!nodes.length) return { x: 0, y: 0 };
    const minX = Math.min(...nodes.map((node) => node.x));
    const minY = Math.min(...nodes.map((node) => node.y));
    const maxX = Math.max(...nodes.map((node) => node.x + node.width));
    const maxY = Math.max(...nodes.map((node) => node.y + node.height));
    return { x: (size.width / 2 - viewport.x) / viewport.k - (minX + maxX) / 2, y: (size.height / 2 - viewport.y) / viewport.k - (minY + maxY) / 2 };
}

function buildLibTVCanvasNode(node: LibTVImportNode, position: Position, parentId: string | undefined, resolveId: (id?: string) => string | undefined): CanvasNodeData {
    const media = node.type === "image" || node.type === "video";
    const storyboard: StoryboardData | undefined = node.storyboard && {
        rows: node.storyboard.rows.map((row, index) =>
            createStoryboardRow(row.shotNumber, {
                ...row,
                id: `${node.id}-shot-${index + 1}`,
                assetBindings: (row.assetBindings || []).map((asset) => ({ ...asset, nodeId: resolveId(asset.nodeId) || asset.nodeId })),
                characters: (row.characters || []).map((character) => ({ ...character, characterImageNodeId: resolveId(character.characterImageNodeId) })),
            }),
        ),
        visibleColumns: ["shotNumber", "durationSeconds", "plotDescription", "shotSize", "lightingAndAtmosphere", "dialogue", "audioEffects", "camera", "imageGenerationPrompt", "videoMotionPrompt", "assets"],
        referenceNodeIds: node.storyboard.referenceNodeIds.map((id) => resolveId(id) || id),
    };
    return {
        id: node.id,
        type: nodeTypes[node.type],
        title: node.title,
        position,
        width: node.width,
        height: node.height,
        parentId,
        metadata: {
            content: node.type === "video" ? buildLibTVVideoSourceUrl(node.content) : node.content,
            ...(node.type === "text" && { textFormat: "markdown" }),
            ...(media && {
                previewContent: node.type === "image" ? buildLibTVImagePreviewUrl(node.content) : buildLibTVVideoPreviewUrl(node.content) || undefined,
                naturalWidth: node.naturalWidth,
                naturalHeight: node.naturalHeight,
                durationMs: node.durationMs,
                mimeType: node.mimeType,
            }),
            ...(node.type === "frame" && { frame: { collapsed: false, expandedWidth: node.width, expandedHeight: node.height } }),
            prompt: node.prompt,
            model: node.model,
            status: node.status || "idle",
            errorDetails: node.errorDetails,
            importSource: node.metadata,
            storyboard,
        },
    };
}
