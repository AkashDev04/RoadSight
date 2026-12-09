import { useState } from "react";
import CaptureScreen from "../citizen/CaptureScreen";
import UploadReport from "../citizen/UploadReport";

export default function ReportView({ accessToken }: { accessToken: string }) {
  const [tab, setTab] = useState<"live" | "upload">("live");
  return (
    <>
      <div className="rs-seg" role="tablist" aria-label="Report method">
        <button type="button" role="tab" aria-selected={tab === "live"} onClick={() => setTab("live")}>Live camera</button>
        <button type="button" role="tab" aria-selected={tab === "upload"} onClick={() => setTab("upload")}>Upload photo or video</button>
      </div>
      {tab === "live" ? <CaptureScreen accessToken={accessToken} /> : <UploadReport accessToken={accessToken} />}
    </>
  );
}
