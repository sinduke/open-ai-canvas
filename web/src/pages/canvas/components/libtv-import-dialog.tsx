import { App, Button, Input, Modal, Tag } from "antd";
import { CircleAlert, ExternalLink, Import, LoaderCircle } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { buildLibTVImportPlan, formatLibTVBatchTime, parseLibTVProjectUUID, type LibTVNodePlacement } from "@/lib/canvas/libtv-import";
import { importLibTVCanvas, type LibTVImportResult } from "@/services/api/libtv";
import type { CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";
import type { CanvasImportSaveStatus } from "../canvas-import-save";

type Props = {
    open: boolean;
    projectId: string;
    viewport: ViewportTransform;
    viewportSize: { width: number; height: number };
    currentNodes: CanvasNodeData[];
    currentConnections: CanvasConnection[];
    onClose: () => void;
    onApply: (nodes: CanvasNodeData[], connections: CanvasConnection[], placements: ReadonlyMap<string, LibTVNodePlacement>) => Promise<CanvasImportSaveStatus>;
};

export function LibTVImportDialog({ open, projectId, viewport, viewportSize, currentNodes, currentConnections, onClose, onApply }: Props) {
    const { message } = App.useApp();
    const [value, setValue] = useState("");
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState<LibTVImportResult | null>(null);
    const plan = useMemo(() => result && buildLibTVImportPlan(result, { nodes: currentNodes, connections: currentConnections }, viewport, viewportSize), [result, currentNodes, currentConnections, viewport, viewportSize]);
    const [saveStarted, setSaveStarted] = useState(false);
    const applyingRef = useRef(false);
    const uuid = useMemo(() => parseLibTVProjectUUID(value), [value]);

    const reset = () => {
        setValue("");
        setResult(null);
        setSaveStarted(false);
    };

    const close = () => {
        if (loading) return;
        reset();
        onClose();
    };

    const changeValue = (nextValue: string) => {
        setValue(nextValue);
        setResult(null);
        setSaveStarted(false);
    };

    const load = async () => {
        if (!uuid) {
            message.error("请填写 LibTV 画布 UUID 或链接");
            return;
        }
        setLoading(true);
        try {
            setResult(await importLibTVCanvas(projectId, uuid));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取 LibTV 画布失败");
        } finally {
            setLoading(false);
        }
    };

    const apply = async () => {
        if (!plan || applyingRef.current) return;
        applyingRef.current = true;
        setSaveStarted(true);
        setLoading(true);
        try {
            const status = await onApply(plan.nodes, plan.connections, plan.placements);
            reset();
            onClose();
            const summary = plan.nodes.length || plan.connections.length ? `${plan.nodes.length} 个节点和 ${plan.connections.length} 条连线` : "导入内容";
            if (status === "pending") message.warning(`已在本机保存 ${summary}，正在后台同步`);
            else message.success(`已保存 ${summary}到云端`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存导入结果失败");
        } finally {
            applyingRef.current = false;
            setLoading(false);
        }
    };

    return (
        <Modal
            className="workspace-modal"
            open={open}
            onCancel={close}
            title="导入 LibTV 画布"
            width={620}
            footer={
                result ? (
                    [
                        <Button key="close" onClick={close}>
                            关闭
                        </Button>,
                        <Button key="apply" type="primary" icon={<Import className="size-4" />} loading={loading} disabled={!saveStarted && !plan?.nodes.length && !plan?.connections.length && !plan?.placements.size} onClick={() => void apply()}>
                            {saveStarted ? "重试保存" : "确认导入"}
                        </Button>,
                    ]
                ) : (
                    <Button type="primary" loading={loading} onClick={() => void load()}>
                        读取画布
                    </Button>
                )
            }
        >
            <div className="space-y-4">
                <div>
                    <label className="mb-2 block text-sm font-medium">LibTV 画布 UUID 或链接</label>
                    <Input
                        value={value}
                        onChange={(event) => changeValue(event.target.value)}
                        placeholder="粘贴 32 位 UUID、画布链接或分享链接"
                        disabled={loading}
                        suffix={uuid && value !== uuid ? <ExternalLink className="size-4 text-foreground/35" /> : null}
                    />
                </div>
                {loading && !result ? (
                    <div className="flex items-center gap-2 text-sm text-foreground/55">
                        <LoaderCircle className="size-4 animate-spin" />
                        正在读取 LibTV 画布…
                    </div>
                ) : null}
                {result && plan ? (
                    <div className="space-y-3">
                        <div className="rounded-xl p-4" style={{ background: "var(--library-surface)" }}>
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                    <div className="text-sm font-semibold">{result.projectName || "LibTV 画布"}</div>
                                    <div className="mt-1 text-sm text-foreground/60">
                                        可导入 {plan.nodes.length} 个节点 · {plan.connections.length} 条连线
                                    </div>
                                </div>
                                <Tag color="blue">批次：{formatLibTVBatchTime(result.batchCreatedAt)}</Tag>
                            </div>
                            <div className="mt-3 text-xs leading-5 text-foreground/50">
                                {plan.reusedCount ? `复用画布内已有的 ${plan.reusedCount} 个节点${plan.placements.size ? `，恢复 ${plan.placements.size} 个节点的分组` : ""}。` : "节点会保留相对位置，并整体放到当前可视区域中心。"}
                            </div>
                        </div>
                        {result.skippedNodes.length || result.skippedConnections.length || result.multiResultNodeCount || result.staleNodeCount || result.reusedFailedNodeCount || result.placeholderNodeCount || result.convertedSpecialCount ? (
                            <div className="flex items-start gap-2 rounded-lg px-3 py-2 text-xs leading-5 text-foreground/60" style={{ background: "var(--surface-hover)" }}>
                                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                                <div>
                                    {result.skippedNodes.length ? <div>{result.skippedNodes.length} 个暂不支持的节点未导入，相关连线已自动忽略。</div> : null}
                                    {!result.skippedNodes.length && result.skippedConnections.length ? <div>{result.skippedConnections.length} 条无效连线已自动忽略。</div> : null}
                                    {result.reusedFailedNodeCount ? <div>{result.reusedFailedNodeCount} 个最近任务失败但仍有历史结果的节点已保留。</div> : null}
                                    {result.placeholderNodeCount ? <div>{result.placeholderNodeCount} 个尚未生成结果的节点已作为占位节点保留。</div> : null}
                                    {result.convertedSpecialCount ? <div>{result.convertedSpecialCount} 个特殊节点已转换为图片参考节点。</div> : null}
                                    {result.multiResultNodeCount ? <div>{result.multiResultNodeCount} 个多结果节点已使用首个结果。</div> : null}
                                    {result.staleNodeCount ? <div>{result.staleNodeCount} 个过期标记节点仍保留现有结果。</div> : null}
                                </div>
                            </div>
                        ) : null}
                        {result.warnings.length ? (
                            <details className="text-xs leading-5 text-foreground/60">
                                <summary>导入提示（{result.warnings.length}）</summary>
                                <ul className="mt-1 max-h-36 list-disc overflow-auto pl-4">
                                    {result.warnings.map((warning) => (
                                        <li key={`${warning.id}-${warning.message}`}>{warning.message}</li>
                                    ))}
                                </ul>
                            </details>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                            <Tag>{saveStarted ? "保存未完成，导入内容仍保留" : "等待确认导入"}</Tag>
                        </div>
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
