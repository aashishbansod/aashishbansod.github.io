import { ImageResponse } from "next/og";
import { COMPANY, FOUNDER, SITE, INTERNSHIP_PUBLIC_INFO } from "@/config/seo";

export const runtime = "nodejs";
export const alt = "CyberNet Careers — Technology internships by CyberNet Technology (CNT)";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  const { assessment, selectionWindowHours } = INTERNSHIP_PUBLIC_INFO;

  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", backgroundColor: "#071426", color: "#ffffff", padding: "48px 60px", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 88, height: 64, borderRadius: 14, backgroundColor: "#38bdf8", color: "#071426", fontSize: 30, fontWeight: 800 }}>CNT</div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 27, fontWeight: 700 }}>{COMPANY.name}</span>
              <span style={{ fontSize: 18, color: "#a5c4dd" }}>Internships &amp; career development</span>
            </div>
          </div>
          <span style={{ fontSize: 20, color: "#7dd3fc" }}>INDIA</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 42 }}>
          <span style={{ fontSize: 70, fontWeight: 800, letterSpacing: -3 }}>{SITE.name}</span>
          <span style={{ fontSize: 36, color: "#7dd3fc", fontWeight: 600 }}>Build practical technology skills.</span>
          <span style={{ fontSize: 24, color: "#cbd5e1", marginTop: 14 }}>Structured assessments, projects and internship programs.</span>
        </div>
        <div style={{ display: "flex", gap: 16, marginTop: 32 }}>
          {[
            `${assessment.questions} MCQs`,
            `${assessment.passingMarks}/${assessment.totalMarks} to pass`,
            `${selectionWindowHours}h plan selection`,
          ].map((label) => (
            <div key={label} style={{ display: "flex", alignItems: "center", justifyContent: "center", flex: 1, padding: "18px 12px", border: "1px solid #334e68", borderRadius: 12, backgroundColor: "#10243a", fontSize: 23, fontWeight: 600 }}>{label}</div>
          ))}
        </div>
        <div style={{ display: "flex", fontSize: 19, color: "#cbd5e1", marginTop: 22 }}>Admin approval → Assessment → Plan → Verified payment → Operations review</div>
        <div style={{ display: "flex", flex: 1 }} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid #334e68", paddingTop: 20 }}>
          <span style={{ fontSize: 21, color: "#cbd5e1" }}>Founded by {FOUNDER.name}</span>
          <span style={{ fontSize: 25, fontWeight: 700, color: "#7dd3fc" }}>{new URL(SITE.url).hostname}</span>
        </div>
      </div>
    ),
    size,
  );
}
