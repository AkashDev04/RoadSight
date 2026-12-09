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
          return (
            <g key={`${detection.class_id ?? detection.class_name}-${index}`}>
              <rect x={x} y={y} width={boxWidth} height={boxHeight} fill="rgba(57,224,170,0.08)" stroke="#39e0aa" strokeWidth={Math.max(2, width / 480)} vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
      </svg>
      {detections.map((d, i) => {
        const x = Math.max(0, Math.min(width, d.bbox_xyxy.x1)), y = Math.max(0, Math.min(height, d.bbox_xyxy.y1));
        const nearTop = y / height < 0.08;
        return <span key={`l${i}`} className="detection-tag" style={{ left: `${(x / width) * 100}%`, top: `${(y / height) * 100}%`, transform: nearTop ? "none" : "translateY(-100%)" }}>{d.class_name} {Math.round(d.confidence * 100)}%</span>;
      })}
    </div>
  );
}
