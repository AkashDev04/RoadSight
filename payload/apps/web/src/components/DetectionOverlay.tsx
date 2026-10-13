import type { CSSProperties } from "react";

export type OverlayDetection = {
  class_id?: number;
  class_name: string;
  confidence: number;
  bbox_xyxy: { x1: number; y1: number; x2: number; y2: number };
};

export default function DetectionOverlay({
  width,
  height,
  detections,
  className = "",
}: {
  width: number;
  height: number;
  detections: OverlayDetection[];
  className?: string;
}) {
  if (width <= 0 || height <= 0) return null;
  const stageStyle: CSSProperties = { aspectRatio: `${width} / ${height}` };
  return (
    <div className={`detection-overlay-stage ${className}`} style={stageStyle}>
      <svg
        className="detection-overlay-svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${detections.length} detection bounding boxes`}
      >
        {detections.map((detection, index) => {
          const x = Math.max(0, Math.min(width, detection.bbox_xyxy.x1));
          const y = Math.max(0, Math.min(height, detection.bbox_xyxy.y1));
          const right = Math.max(x, Math.min(width, detection.bbox_xyxy.x2));
          const bottom = Math.max(y, Math.min(height, detection.bbox_xyxy.y2));
          const boxWidth = right - x;
          const boxHeight = bottom - y;
          if (!Number.isFinite(boxWidth) || !Number.isFinite(boxHeight) || boxWidth <= 0 || boxHeight <= 0) return null;
          const label = `${detection.class_name} ${Math.round(detection.confidence * 100)}%`;
          const labelWidth = Math.min(width - x, Math.max(96, label.length * 7 + 14));
          const labelY = y >= 24 ? y - 23 : y;
          return (
            <g key={`${detection.class_id ?? detection.class_name}-${index}`}>
              <rect x={x} y={y} width={boxWidth} height={boxHeight} fill="rgba(57,224,170,0.08)" stroke="#39e0aa" strokeWidth={Math.max(2, width / 480)} vectorEffect="non-scaling-stroke" />
              <rect x={x} y={labelY} width={labelWidth} height={22} rx={3} fill="#0c3029" stroke="#39e0aa" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              <text x={x + 6} y={labelY + 15} fill="#eafff7" fontSize={Math.max(11, width / 64)} fontWeight={600}>{label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
