import { describe, expect, test } from "bun:test";

import { buildLibTVImagePreviewUrl, buildLibTVImportPlan, buildLibTVVideoPreviewUrl, buildLibTVVideoSourceUrl, formatLibTVBatchTime, parseLibTVProjectUUID } from "../src/lib/canvas/libtv-import";
import type { LibTVImportNode, LibTVImportResult } from "../src/services/api/libtv";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

test("repairs a previous media-only import and remaps its storyboard and edges without new media", () => {
    const source = (nodeKey: string, batchId = "new"): LibTVImportNode["metadata"] => ({ provider: "libtv", projectUuid: "project-a", nodeKey, batchId });
    const sourceNode = (key: string, type: LibTVImportNode["type"], x: number, y: number, extra: Partial<LibTVImportNode> = {}): LibTVImportNode => ({
        id: "libtv-new-" + key,
        type,
        title: key,
        x,
        y,
        width: 100,
        height: 100,
        content: "",
        metadata: source(key),
        ...extra,
    });
    const sourceNodes = [
        sourceNode("frame", "frame", 60, 80),
        sourceNode("image", "image", 70, 95, { parentId: "libtv-new-frame" }),
        sourceNode("video", "video", 0, 0),
        sourceNode("text", "text", 0, 300, { content: "**稿件**" }),
        sourceNode("script", "script", 300, 0, {
            storyboard: {
                referenceNodeIds: ["libtv-new-image"],
                rows: [{ shotNumber: 1, durationSeconds: 12, assetBindings: [{ nodeId: "libtv-new-image", role: "prop", priority: 1 }] }],
            },
        }),
    ];
    const result: LibTVImportResult = {
        batchId: "new",
        batchCreatedAt: "",
        projectUuid: "project-a",
        projectName: "",
        nodes: sourceNodes,
        connections: [
            { id: "libtv-new-image-video", fromNodeId: "libtv-new-image", toNodeId: "libtv-new-video" },
            { id: "libtv-new-text-video", fromNodeId: "libtv-new-text", toNodeId: "libtv-new-video" },
        ],
        importedNodeCount: 5,
        importedConnectionCount: 2,
        skippedNodes: [],
        skippedConnections: [],
        warnings: [],
        multiResultNodeCount: 0,
        staleNodeCount: 0,
        reusedFailedNodeCount: 0,
        placeholderNodeCount: 0,
        convertedSpecialCount: 0,
    };
    const oldImage: CanvasNodeData = {
        id: "libtv-old-image",
        type: CanvasNodeType.Image,
        title: "edited",
        position: { x: 110, y: 215 },
        width: 100,
        height: 100,
        metadata: { importSource: source("image", "old"), assetId: "existing-asset" },
    };
    const oldVideo: CanvasNodeData = {
        id: "libtv-old-video",
        type: CanvasNodeType.Video,
        title: "video",
        position: { x: 100, y: 200 },
        width: 100,
        height: 100,
        metadata: { importSource: source("video", "old") },
    };
    const current = {
        nodes: [oldImage, oldVideo],
        connections: [{ id: "libtv-old-image-video", fromNodeId: oldImage.id, toNodeId: oldVideo.id }],
    };
    const viewport = { x: 0, y: 0, k: 1 };
    const size = { width: 600, height: 400 };
    const plan = buildLibTVImportPlan(result, current, viewport, size);
    expect(plan.reusedCount).toBe(2);
    expect(plan.nodes.map((node) => node.type)).toEqual([CanvasNodeType.Frame, CanvasNodeType.Text, CanvasNodeType.Script]);
    expect(plan.nodes[1].metadata?.content).toBe("**稿件**");
    expect(plan.placements.get(oldImage.id)).toEqual({ parentId: "libtv-new-frame", position: { x: 170, y: 295 } });
    expect(plan.nodes[2].metadata?.storyboard?.referenceNodeIds).toEqual([oldImage.id]);
    expect(plan.nodes[2].metadata?.storyboard?.rows[0].assetBindings[0].nodeId).toBe(oldImage.id);
    expect(plan.connections).toEqual([{ id: "libtv-new-text-video", fromNodeId: "libtv-new-text", toNodeId: oldVideo.id }]);

    const repaired = { nodes: [{ ...oldImage, ...plan.placements.get(oldImage.id) }, oldVideo, ...plan.nodes], connections: [...current.connections, ...plan.connections] };
    const retry = buildLibTVImportPlan({ ...result, batchId: "another", connections: result.connections.map((edge) => ({ ...edge, id: edge.id.replace("libtv-new-", "libtv-another-") })) }, repaired, viewport, size);
    expect(retry.nodes).toHaveLength(0);
    expect(retry.connections).toHaveLength(0);
    expect(retry.placements.size).toBe(0);
    expect(repaired.nodes[0].metadata?.assetId).toBe("existing-asset");
});

describe("LibTV canvas import helpers", () => {
    test("extracts projectId from LibTV share links", () => {
        expect(parseLibTVProjectUUID("https://www.liblib.tv/canvas/share?spaceId=5858202&projectId=dda7684b670b4e57b6027f1334fe6056")).toBe("dda7684b670b4e57b6027f1334fe6056");
    });

    test("accepts direct UUIDs and rejects unrelated links", () => {
        expect(parseLibTVProjectUUID("292A69D540774A9AB9872D8337C9FD0B")).toBe("292a69d540774a9ab9872d8337c9fd0b");
        expect(parseLibTVProjectUUID("https://api.liblib.tv/api/canvas/project/detail?uuid=292a69d540774a9ab9872d8337c9fd0b")).toBe("292a69d540774a9ab9872d8337c9fd0b");
        expect(parseLibTVProjectUUID("https://example.com/not-a-canvas")).toBe("");
    });

    test("formats the readable batch label to local yyyyMMddHHmm", () => {
        const localTime = new Date(2026, 7, 19, 5, 2);
        expect(formatLibTVBatchTime(localTime.toISOString())).toBe("202608190502");
    });

    test("uses a LibTV CDN thumbnail without changing the original media contract", () => {
        const original = "https://libtv-res.liblib.art/path/example.png";
        expect(buildLibTVImagePreviewUrl(original)).toBe("https://libtv-res.liblib.art/path/example.png?x-oss-process=image%2Fresize%2Cw_960");
        expect(buildLibTVImagePreviewUrl("https://example.com/path/example.png")).toBe("https://example.com/path/example.png");
    });

    test("builds a 400px OSS snapshot for LibTV videos only", () => {
        const original = "https://libtv-res.liblib.art/path/example.mp4";
        expect(buildLibTVVideoPreviewUrl(original)).toBe("https://libtv-res.liblib.art/path/example.mp4?x-oss-process=video%2Fsnapshot%2Ct_0%2Cf_jpg%2Cw_400%2Cm_fast%2Car_auto");
        expect(buildLibTVVideoPreviewUrl("https://example.com/path/example.mp4")).toBe("");
        expect(buildLibTVVideoPreviewUrl("not-a-url")).toBe("");
    });

    test("removes a persisted OSS snapshot transform before video playback", () => {
        const snapshot = "https://libtv-res.liblib.art/path/example.mp4?x-oss-process=video%2Fsnapshot%2Ct_0%2Cf_jpg%2Cw_400";
        expect(buildLibTVVideoSourceUrl(snapshot)).toBe("https://libtv-res.liblib.art/path/example.mp4");
        expect(buildLibTVVideoSourceUrl("https://example.com/path/example.mp4?x-oss-process=video%2Fsnapshot")).toBe("https://example.com/path/example.mp4?x-oss-process=video%2Fsnapshot");
    });
});
