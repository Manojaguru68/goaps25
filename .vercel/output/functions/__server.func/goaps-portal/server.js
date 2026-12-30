"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const {
  renderCaptchaPNG,
  renderDemoPhotoPNG,
  renderDemoSignPNG,
  generatePDF,
  jpegSize,
} = require("./lib/pdf_png");

const {
  master,
  lookupLabel,
  makeFingerprint,
  computeApplicationFee,
  computeAddPaperFee,
  defaultBaseApplication,
  createInitialDB,
  buildApplicationPayload,
} = require("./lib/seed");

const ROOT_DIR = typeof __dirname === "string" ? __dirname : "/bundle";
const BUNDLED_DATA = path.join(ROOT_DIR, "data");

function dirIsWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, ".write-probe");
    fs.writeFileSync(probe, "ok");
    fs.unlinkSync(probe);
    return true;
  } catch (_) {
    return false;
  }
}

// Vercel serves the bundle read-only. Keep writes in /tmp and copy the seed files there.
let DATA_DIR = BUNDLED_DATA;
try {
  if (!dirIsWritable(path.join(BUNDLED_DATA, "uploads"))) {
    DATA_DIR = "/tmp/goaps-data";
    fs.mkdirSync(path.join(DATA_DIR, "uploads"), { recursive: true });
    fs.mkdirSync(path.join(DATA_DIR, "media"), { recursive: true });
    const bundledMedia = path.join(BUNDLED_DATA, "media");
    if (fs.existsSync(bundledMedia)) {
      fs.cpSync(bundledMedia, path.join(DATA_DIR, "media"), { recursive: true });
    }
    const bundledDb = path.join(BUNDLED_DATA, "db.json");
    const tmpDb = path.join(DATA_DIR, "db.json");
    if (fs.existsSync(bundledDb) && !fs.existsSync(tmpDb)) {
      fs.copyFileSync(bundledDb, tmpDb);
    }
  }
} catch (_) {
  DATA_DIR = BUNDLED_DATA;
}

const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const MEDIA_DIR = path.join(DATA_DIR, "media");
const DB_FILE = path.join(DATA_DIR, "db.json");

function ensureCandidateMedia(database) {
  const user = database.users && database.users.R154E46;
  if (!user) return false;
  if (!user.uploadedFiles) user.uploadedFiles = {};
  const specs = [
    ["photo", "photo.jpg", "image/jpeg", "photographUploaded"],
    ["sign", "sign.jpg", "image/jpeg", "signatureUploaded"],
  ];
  let changed = false;
  for (const [key, file, contentType, flag] of specs) {
    const src = path.join(MEDIA_DIR, "R154E46", file);
    if (!fs.existsSync(src)) continue;
    const relPath = path.join("R154E46", file);
    const dest = path.join(UPLOAD_DIR, relPath);
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
    } catch (_) {
      continue;
    }
    const srcStat = fs.statSync(src);
    if (!fs.existsSync(dest) || fs.statSync(dest).size !== srcStat.size) {
      try {
        fs.copyFileSync(src, dest);
      } catch (_) {
        /* read-only deploy keeps the bundled upload */
      }
    }
    const prev = user.uploadedFiles[key];
    if (!prev || prev.relPath !== relPath.replace(/\\/g, "/") || prev.size !== srcStat.size) {
      user.uploadedFiles[key] = {
        relPath: relPath.split(path.sep).join("/"),
        contentType,
        size: srcStat.size,
        uploadedAt: new Date().toISOString(),
      };
      user[flag] = true;
      changed = true;
    }
  }
  return changed;
}

// ─── Persistent JSON DB ──────────────────────────────────────────────────────
function loadDB() {
  if (fs.existsSync(DB_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
      if (parsed && parsed.users) {
        if (!parsed.sessions) parsed.sessions = {};
        if (!parsed.otps) parsed.otps = {};
        if (!parsed.inbox) parsed.inbox = [];
        if (!parsed.transactions) parsed.transactions = {};
        return parsed;
      }
    } catch (_) {}
  }
  const initial = createInitialDB();
  initial.sessions = {};
  initial.otps = {};
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
  } catch (_) {
    /* read-only deploy keeps the in-memory database */
  }
  return initial;
}

let db = loadDB();
const captchaStore = new Map(); // ctoken -> { expr, answer, createdAt }
let lastCaptcha = null;

function saveDB() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  } catch (_) {
    // Deployed filesystem is read-only; keep this instance in memory.
  }
}

if (ensureCandidateMedia(db)) saveDB();

function addInboxMessage(to, subject, body, otp = null) {
  db.inbox.unshift({
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
    time: new Date().toISOString(),
    to,
    subject,
    body,
    otp,
  });
  if (db.inbox.length > 50) db.inbox.length = 50;
}

// ─── Utilities ───────────────────────────────────────────────────────────────
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".pdf": "application/pdf",
};

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch (_) {
        out[k] = v;
      }
    }
  }
  return out;
}

function sendJSON(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function ok(res, data = null, error = {}, npage = undefined, extraHeaders = {}) {
  const payload = { status: 3000, data, error };
  if (npage !== undefined) payload.npage = npage;
  sendJSON(res, 200, payload, extraHeaders);
}

function failAlert(res, errAlert, fieldErrors = {}, status = 4000, npage = undefined) {
  const payload = {
    status,
    data: null,
    error: { ...fieldErrors, errAlert },
  };
  if (npage !== undefined) payload.npage = npage;
  sendJSON(res, 200, payload);
}

function readRawBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readParsedBody(req) {
  const raw = await readRawBody(req);
  const ct = (req.headers["content-type"] || "").toLowerCase();
  const str = raw.toString("utf8").trim();
  if (!str) return {};
  if (ct.includes("application/x-www-form-urlencoded")) {
    const sp = new URLSearchParams(str);
    const out = {};
    for (const [k, v] of sp.entries()) out[k] = v;
    return out;
  }
  try {
    return JSON.parse(str); // supports objects AND scalar JSON values (int/bool/string)
  } catch (_) {
    return str;
  }
}

function parseMultipart(req, buffer) {
  const ct = req.headers["content-type"] || "";
  const m = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!m) return [];
  const boundary = Buffer.from("--" + (m[1] || m[2]));
  const parts = [];
  let pos = buffer.indexOf(boundary);
  while (pos !== -1) {
    const nextPos = buffer.indexOf(boundary, pos + boundary.length);
    if (nextPos === -1) break;
    let slice = buffer.subarray(pos + boundary.length, nextPos);
    if (slice.subarray(0, 2).toString() === "\r\n") slice = slice.subarray(2);
    if (slice.subarray(slice.length - 2).toString() === "\r\n") {
      slice = slice.subarray(0, slice.length - 2);
    }
    const headerEnd = slice.indexOf("\r\n\r\n");
    if (headerEnd !== -1) {
      const headerStr = slice.subarray(0, headerEnd).toString("utf8");
      const data = slice.subarray(headerEnd + 4);
      const disp = headerStr.match(/content-disposition:\s*form-data;([^\r\n]+)/i);
      const nameMatch = disp && disp[1].match(/\bname="([^"]+)"/i);
      const fileMatch = disp && disp[1].match(/\bfilename="([^"]*)"/i);
      const typeMatch = headerStr.match(/content-type:\s*([^\r\n]+)/i);
      parts.push({
        name: nameMatch ? nameMatch[1] : "",
        filename: fileMatch ? path.basename(fileMatch[1]) : "",
        contentType: typeMatch ? typeMatch[1].trim() : "application/octet-stream",
        data,
      });
    }
    pos = nextPos;
  }
  return parts;
}

const COOKIE_SECRET = process.env.GOAPS_SECRET || "goaps-demo-cookie-key";

function signCookie(value) {
  const mac = crypto.createHmac("sha256", COOKIE_SECRET).update(String(value)).digest("hex");
  return `${encodeURIComponent(String(value))}.${mac}`;
}

function unsignCookie(token) {
  if (!token || !token.includes(".")) return null;
  const dot = token.lastIndexOf(".");
  const value = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", COOKIE_SECRET).update(decodeURIComponent(value)).digest("hex");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return decodeURIComponent(value);
  } catch (_) {
    return null;
  }
}

function cookieHeader(name, value, maxAge) {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  return parts.join("; ");
}

function findUser(identifier) {
  if (!identifier) return null;
  const key = String(identifier).trim();
  const upper = key.toUpperCase();
  if (db.users[upper]) return db.users[upper];
  const lower = key.toLowerCase();
  return (
    Object.values(db.users).find(
      (u) => String(u.email).toLowerCase() === lower
    ) || null
  );
}

function getSessionUser(req) {
  const cookies = parseCookies(req);
  const sid = cookies.GOAPS_SESSION;
  if (sid && db.sessions[sid]) {
    return db.users[db.sessions[sid]] || null;
  }
  const appId = unsignCookie(cookies.GOAPS_UID || "");
  return (appId && db.users[appId]) || null;
}

function getCtoken(req) {
  const cookies = parseCookies(req);
  return cookies["C-token"] || null;
}

function checkCaptcha(req, submittedCaptcha) {
  if (!db.captchaEnabled) return true;
  const val = String(submittedCaptcha ?? "").trim();
  if (!val) return false;
  const ctoken = getCtoken(req);
  if (ctoken && captchaStore.has(ctoken)) {
    return captchaStore.get(ctoken).answer === val;
  }
  const cookies = parseCookies(req);
  const signed = unsignCookie(cookies["C-proof"] || "");
  if (signed !== null && signed === val) return true;
  if (lastCaptcha && lastCaptcha.answer === val) return true;
  return false;
}

function generateCaptchaExpr() {
  const add = Math.random() >= 0.45;
  if (add) {
    const a = Math.floor(Math.random() * 10);
    const b = Math.floor(Math.random() * (10 - a));
    return { expr: `${a} + ${b} =`, answer: String(a + b) };
  }
  const a = 2 + Math.floor(Math.random() * 8);
  const b = Math.floor(Math.random() * (a + 1));
  return { expr: `${a} - ${b} =`, answer: String(a - b) };
}

function saveUserUpload(user, key, part) {
  if (!part || !part.data || part.data.length === 0) return null;
  const userDir = path.join(UPLOAD_DIR, user.applicationId);
  fs.mkdirSync(userDir, { recursive: true });
  let ext = ".bin";
  if (part.contentType.includes("pdf") || part.data.slice(0, 4).toString() === "%PDF") {
    ext = ".pdf";
  } else if (
    part.contentType.includes("png") ||
    part.data.slice(0, 4).toString("hex") === "89504e47"
  ) {
    ext = ".png";
  } else if (part.contentType.includes("jpeg") || part.contentType.includes("jpg")) {
    ext = ".jpg";
  } else if (part.filename && path.extname(part.filename)) {
    ext = path.extname(part.filename).toLowerCase();
  }
  const relPath = path.join(user.applicationId, `${key}_${Date.now()}${ext}`);
  fs.writeFileSync(path.join(UPLOAD_DIR, relPath), part.data);
  user.uploadedFiles[key] = {
    relPath,
    contentType: part.contentType,
    size: part.data.length,
    uploadedAt: new Date().toISOString(),
  };
  return user.uploadedFiles[key];
}

function verifyOTPCode(appId, submittedOtp) {
  const code = String(submittedOtp ?? "").trim();
  if (!code) return false;
  if (code === "123456") return true;
  const entry = db.otps[appId];
  return Boolean(entry && (entry.email === code || entry.mobile === code || entry.reset === code));
}

function placedUpload(user, key, x, top, dw) {
  const rec = user.uploadedFiles && user.uploadedFiles[key];
  if (!rec || !rec.relPath) return null;
  const file = path.join(UPLOAD_DIR, rec.relPath);
  if (!fs.existsSync(file)) return null;
  const data = fs.readFileSync(file);
  const size = jpegSize(data);
  if (!size || size.components !== 3) return null;
  const dh = Math.max(16, Math.round((dw * size.h) / size.w));
  return { data, w: size.w, h: size.h, x, y: top - dh, dw, dh };
}

function candidateDocuments(user) {
  const images = [];
  const photo = placedUpload(user, "photo", 456, 726, 86);
  if (photo) images.push(photo);
  const sign = placedUpload(user, "sign", 430, (photo ? photo.y : 600) - 6, 112);
  if (sign) images.push(sign);
  return images;
}

function buildApplicationPDF(user) {
  const lines = [
    { heading: "Candidate & Application Summary" },
    { label: "Enrollment ID", value: user.applicationId },
    { label: "Candidate Name", value: user.applicantName },
    { label: "Date of Birth", value: user.dob },
    { label: "Gender", value: user.gender },
    { label: "Nationality", value: user.nationality === "Indian" ? "Indian" : user.nationalityValue },
    { label: "Category", value: lookupLabel(master.categoryList, user.category, "GEN") },
    { label: "Person with Disability (PwD)", value: user.pwd ? `Yes (${user.pwdPercent || "40"}%)` : "No" },
    { label: "Email Address", value: user.email },
    { label: "Mobile Number", value: `${user.countryCode || "+91"} ${user.mobileNo}` },
    { label: "Photo ID", value: `${lookupLabel(master.idProofList, user.idProof)} - ${user.idProofNo}` },
    { label: "Parent / Guardian", value: `${user.parentName} (${user.parentRelation})` },
    { heading: "Exam Papers & Test Cities" },
    { label: "No. of Papers", value: String(user.noOfPapers) },
    { label: "GATE Paper 1", value: lookupLabel(master.paperList, user.gatePaper) },
  ];
  if (Number(user.noOfPapers) === 2 && user.gatePaper2 && user.gatePaper2 !== "-1") {
    lines.push({ label: "GATE Paper 2", value: lookupLabel(master.paperList, user.gatePaper2) });
  }
  lines.push(
    { label: "Exam City Choice 1", value: lookupLabel(master.examCitiesList, user.examCity1) },
    { label: "Exam City Choice 2", value: lookupLabel(master.examCitiesList, user.examCity2) },
    { label: "Exam City Choice 3", value: lookupLabel(master.examCitiesList, user.examCity3) },
    { heading: "Correspondence Address & Qualifying Degree" },
    {
      label: "Address",
      value: [user.corrAddrLine1, user.corrAddrLine2, user.corrAddrCity, lookupLabel(master.stateList, user.corrAddrState), user.corrAddrPincode]
        .filter(Boolean)
        .join(", "),
    },
    { label: "Qualifying Degree", value: `${lookupLabel(master.degreeList, user.qualifyingDegree)} (${user.yearOfQualifyingDegree})` },
    { label: "Discipline", value: lookupLabel(master.degreeDisciplineList, user.disciplineOfQualifyingDegree) },
    { label: "Institution / University", value: `${user.collegeName} / ${user.universityName}` },
    { heading: "Status & Fee" },
    { label: "Application Status", value: user.statusMessage },
    { label: "Fee Amount", value: `INR ${user.appFee || 0}.00` },
    { label: "Digital Fingerprint", value: user.duphash }
  );
  return generatePDF({
    title: "GATE 2025 - Application Form Summary",
    subtitle: "Organising Institute: Indian Institute of Technology Roorkee (GOAPS)",
    lines,
    footer: `GOAPS 2025 Demo Portal | Generated for ${user.applicationId}`,
    images: candidateDocuments(user),
  });
}

function buildAdmitCardPDF(user, regId) {
  const cards = user.admitCards && user.admitCards.length ? user.admitCards : [];
  const card =
    cards.find((c) => c.registrationId === regId) ||
    cards[0] || {
      registrationId: `${user.gatePaper || "CS"}25S16000001`,
      gatePaper: lookupLabel(master.paperList, user.gatePaper, "Computer Science (CS)"),
      session: "1 (Forenoon: 09:30 AM - 12:30 PM)",
      examDate: "Saturday, 01 February 2025",
      centreName: `${lookupLabel(master.examCitiesList, user.examCity1, "New Delhi")} - Test Centre 01`,
    };
  return generatePDF({
    title: "GATE 2025 - ADMIT CARD",
    subtitle: "Indian Institute of Technology Roorkee | Organising Institute",
    lines: [
      { heading: "Candidate Details" },
      { label: "Registration Number", value: card.registrationId },
      { label: "Enrollment ID", value: user.applicationId },
      { label: "Candidate Name", value: user.applicantName },
      { label: "Parent / Guardian", value: user.parentName },
      { label: "Photo ID Proof", value: `${lookupLabel(master.idProofList, user.idProof)} (${user.idProofNo})` },
      { heading: "Examination Schedule & Venue" },
      { label: "GATE Paper", value: lookupLabel(master.paperList, card.gatePaper, card.gatePaper) },
      { label: "Examination Date", value: card.examDate || "February 2025" },
      { label: "Session & Timing", value: card.session },
      { label: "Examination Centre", value: card.centreName || lookupLabel(master.examCitiesList, user.examCity1) },
      { heading: "Important Instructions" },
      "1. Bring a printed copy of this Admit Card and the original valid Photo ID mentioned above.",
      "2. Report to the examination centre at least 90 minutes before the scheduled start of examination.",
      "3. Digital Fingerprint: " + user.duphash,
    ],
    footer: `GATE 2025 Admit Card | ${card.registrationId}`,
    images: candidateDocuments(user),
  });
}

function buildScoreCardPDF(user, regId) {
  const results = user.results && user.results.length ? user.results : [];
  const resObj =
    results.find((r) => r.registrationId === regId) ||
    results[0] || {
      paperCode: user.gatePaper || "CS",
      paperName: lookupLabel(master.paperList, user.gatePaper),
      registrationId: `${user.gatePaper || "CS"}25S16000001`,
      displayMarks: "64.50",
      score: "760",
      air: "512",
      qualMarksGeneral: "29.2",
      qualMarksOBC: "26.2",
      qualMarksSCSTPwD: "19.4",
    };
  return generatePDF({
    title: "GATE 2025 SCORECARD",
    subtitle: "Organising Institute: Indian Institute of Technology Roorkee",
    lines: [
      { heading: "Candidate Details" },
      { label: "Name of Candidate", value: user.applicantName },
      { label: "Parent's / Guardian's Name", value: user.parentName },
      { label: "Registration Number", value: resObj.registrationId },
      { label: "Date of Birth", value: user.dob },
      { label: "Examination Paper", value: `${resObj.paperName} (${resObj.paperCode})` },
      { heading: "Performance Summary" },
      { label: "Marks Out of 100", value: resObj.displayMarks },
      { label: "GATE Score", value: resObj.score },
      { label: "All India Rank (AIR)", value: resObj.air },
      { label: "Total Candidates Appeared", value: "170825" },
      { heading: "Qualifying Marks" },
      { label: "General / EWS", value: resObj.qualMarksGeneral },
      { label: "OBC (NCL)", value: resObj.qualMarksOBC },
      { label: "SC / ST / PwD", value: resObj.qualMarksSCSTPwD },
      { heading: "Validity", value: "Valid up to March 31, 2028" },
      { label: "Digital Fingerprint", value: user.duphash },
    ],
    footer: `GATE 2025 Official Scorecard (Demo) | ${resObj.registrationId}`,
    images: candidateDocuments(user),
  });
}

// ─── Gateway Simulation HTML ─────────────────────────────────────────────────
function renderMockGatewayHTML(tx, user) {
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>GOAPS 2025 Payment Gateway Simulator</title>
<style>
  body { font-family: "Segoe UI", Roboto, Arial, sans-serif; background: #f3f6fb; margin: 0; padding: 24px; color: #1f2937; }
  .card { max-width: 560px; margin: 32px auto; background: #fff; border-radius: 10px; box-shadow: 0 8px 28px rgba(15, 23, 42, .12); overflow: hidden; border: 1px solid #e5e7eb; }
  .hdr { background: linear-gradient(135deg, #0b3d91, #1976d2); color: #fff; padding: 18px 24px; }
  .hdr h1 { margin: 0; font-size: 19px; font-weight: 600; }
  .hdr p { margin: 4px 0 0; font-size: 13px; opacity: 0.9; }
  .bdy { padding: 22px 24px; }
  .summary { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin-bottom: 18px; }
  .row { display: flex; justify-content: space-between; padding: 5px 0; font-size: 14px; }
  .row strong { color: #0f172a; }
  .amt { font-size: 20px; font-weight: 700; color: #0b3d91; border-top: 1px dashed #cbd5e1; margin-top: 8px; padding-top: 8px; }
  .methods { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 20px; }
  .method { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px 12px; display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; }
  .method input { accent-color: #1976d2; }
  .actions { display: flex; gap: 12px; }
  button { flex: 1; padding: 12px 16px; border: none; border-radius: 6px; font-size: 14px; font-weight: 600; cursor: pointer; }
  .btn-ok { background: #16a34a; color: #fff; }
  .btn-ok:hover { background: #15803d; }
  .btn-fail { background: #e11d48; color: #fff; }
  .btn-fail:hover { background: #be123c; }
  .note { margin-top: 14px; font-size: 12px; color: #64748b; text-align: center; }
</style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <h1>IIT Roorkee - GATE 2025 Payment Gateway</h1>
      <p>Simulated Payment Aggregator (GOAPS 2025 End-to-End Demo)</p>
    </div>
    <div class="bdy">
      <div class="summary">
        <div class="row"><span>Merchant</span><strong>IIT Roorkee (GATE 2025)</strong></div>
        <div class="row"><span>Transaction Ref</span><strong>${esc(tx.txId)}</strong></div>
        <div class="row"><span>Enrollment ID</span><strong>${esc(user.applicationId)}</strong></div>
        <div class="row"><span>Candidate Name</span><strong>${esc(user.applicantName)}</strong></div>
        <div class="row"><span>Purpose</span><strong>${esc(tx.label)}</strong></div>
        <div class="row amt"><span>Payable Amount</span><strong>&#8377; ${esc(tx.amount)}.00</strong></div>
      </div>
      <form method="POST" action="/goapsbe/api/auth/payment/paymentRedirectCommon">
        <input type="hidden" name="txId" value="${esc(tx.txId)}" />
        <input type="hidden" name="encRequest" value="${esc(tx.txId)}" />
        <div style="font-size:13px;font-weight:600;margin-bottom:8px;">Select Payment Mode</div>
        <div class="methods">
          <label class="method"><input type="radio" name="mode" value="UPI" checked /> UPI / QR Code</label>
          <label class="method"><input type="radio" name="mode" value="Debit Card" /> Debit / Credit Card</label>
          <label class="method"><input type="radio" name="mode" value="Net Banking" /> Net Banking</label>
          <label class="method"><input type="radio" name="mode" value="Wallet" /> Wallets</label>
        </div>
        <div class="actions">
          <button type="submit" name="status" value="SUCCESS" class="btn-ok" id="btnPaySuccess">Pay &#8377;${esc(tx.amount)} (Simulate Success)</button>
          <button type="submit" name="status" value="FAILED" class="btn-fail" id="btnPayFail">Simulate Failure</button>
        </div>
      </form>
      <div class="note">No real money is charged. Payment settles locally and redirects back to /postPayment.</div>
    </div>
  </div>
</body>
</html>`;
}

// ─── Settle Successful Transaction Effects ───────────────────────────────────
function applyTransactionSuccess(user, tx, mode) {
  const bankRef = "HDFC" + String(Date.now()).slice(-10);
  const receipt = {
    paymentReceived: true,
    gatewayTransactionRefNo: tx.txId,
    gatewayBankRefNo: bankRef,
    feeAmount: String(tx.amount),
    applicantName: user.applicantName,
    applicationId: user.applicationId,
    paymentTypeName: tx.label,
    gatewayPaymentStatus: "Success",
    updatedVia: mode || "UPI",
    transactionDate: new Date().toISOString(),
  };

  if (tx.actionType === "APPLICATION_FEE" || tx.actionType === "PARTIAL_PAYMENT") {
    user.statusId = Math.max(Number(user.statusId) || 0, 13);
    user.partialFee = 0;
    user.statusMessage =
      "Application submitted and payment verified successfully. Under scrutiny.";
    user.appFee = tx.amount;
  } else if (tx.actionType === "ADD_PAPER" && tx.payload) {
    user.noOfPapers = 2;
    user.gatePaper2 = tx.payload.gatePaper2;
    user.gateSubpaper2 = tx.payload.gateSubpaper2 || "-1";
    user.gateSubPaper2 = user.gateSubpaper2;
    user.appFee = Number(user.appFee || 0) + Number(tx.amount);
    user.statusMessage = `Additional GATE Paper (${user.gatePaper2}) added and fee paid.`;
  } else if (tx.actionType === "CHANGE_NAME" && tx.payload) {
    user.firstName = tx.payload.firstName || user.firstName;
    user.middleName = tx.payload.middleName ?? "";
    user.lastName = tx.payload.lastName ?? "";
    user.applicantName =
      tx.payload.applicantName ||
      [user.firstName, user.middleName, user.lastName].filter(Boolean).join(" ").trim();
    user.statusMessage = `Candidate name updated to ${user.applicantName}.`;
  } else if (tx.actionType === "CHANGE_DOB" && tx.payload) {
    user.dobDay = tx.payload.dobDay || user.dobDay;
    user.dobMonth = tx.payload.dobMonth || user.dobMonth;
    user.dobYear = tx.payload.dobYear || user.dobYear;
    user.dob = `${user.dobDay}-${user.dobMonth}-${user.dobYear}`;
    user.statusMessage = `Date of birth updated to ${user.dob}.`;
  } else if (tx.actionType === "CHANGE_PAPER" && tx.payload) {
    if (tx.payload.gatePaper && tx.payload.gatePaper !== "-1") {
      user.gatePaper = tx.payload.gatePaper;
      user.gateSubpaper = tx.payload.gateSubpaper || "-1";
      user.gateSubPaper = user.gateSubpaper;
    }
    if (tx.payload.gatePaper2 && tx.payload.gatePaper2 !== "-1") {
      user.gatePaper2 = tx.payload.gatePaper2;
      user.gateSubpaper2 = tx.payload.gateSubpaper2 || "-1";
      user.gateSubPaper2 = user.gateSubpaper2;
    }
    user.paperChanged = true;
    user.statusMessage = `GATE paper updated (${user.gatePaper}${
      user.gatePaper2 && user.gatePaper2 !== "-1" ? ", " + user.gatePaper2 : ""
    }).`;
  } else if (tx.actionType === "CHANGE_CITY" && tx.payload) {
    user.examCity1 = tx.payload.examCity1 || user.examCity1;
    user.examCity2 = tx.payload.examCity2 || user.examCity2;
    user.examCity3 = tx.payload.examCity3 || user.examCity3;
    user.statusMessage = "Examination city preferences updated.";
  } else if (tx.actionType === "CHANGE_PERSONAL_1" && tx.payload) {
    Object.assign(user, tx.payload);
    user.statusMessage = "Category / PwD details updated successfully.";
  } else if (tx.actionType === "CONTEST_ANS_KEY") {
    for (const q of user.contestedQuestions || []) {
      q.paymentReceived = true;
      q.gatewayTransactionRefNo = tx.txId;
    }
    user.statusMessage = "Answer key challenge fee received.";
  } else if (tx.actionType === "SCORE_CARD") {
    user.statusId = 52;
    user.statusMessage = "Scorecard fee received. Scorecard ready for download.";
  }

  user.pendingAction = null;
  user.lastPayment = receipt;
  user.payments.push(receipt);
  return receipt;
}

// ─── API Router (/goapsbe/api/...) ───────────────────────────────────────────
async function handleAPI(req, res, pathname, query) {
  const apiPath = pathname.replace(/^\/goapsbe/, "");
  const method = req.method.toUpperCase();

  // ── Demo Control APIs ──
  if (apiPath === "/api/demo/status" && method === "GET") {
    const ctoken = getCtoken(req);
    const activeCaptcha =
      (ctoken && captchaStore.get(ctoken)) || lastCaptcha || null;
    const sessionUser = getSessionUser(req);
    return sendJSON(res, 200, {
      status: 3000,
      portalStage: db.portalStage,
      captchaEnabled: db.captchaEnabled,
      currentUser: sessionUser
        ? {
            applicationId: sessionUser.applicationId,
            applicantName: sessionUser.applicantName,
            statusId: sessionUser.statusId,
            appStage: sessionUser.appStage,
          }
        : null,
      activeCaptchaExpr: activeCaptcha ? activeCaptcha.expr : null,
      activeCaptchaAnswer: activeCaptcha ? activeCaptcha.answer : null,
      users: Object.values(db.users).map((u) => ({
        applicationId: u.applicationId,
        applicantName: u.applicantName,
        email: u.email,
        password: u.password,
        statusId: u.statusId,
        appStage: u.appStage,
        gatePaper: u.gatePaper,
        noOfPapers: u.noOfPapers,
        pwd: u.pwd,
      })),
      inbox: db.inbox,
    });
  }

  if (apiPath === "/api/demo/stage" && method === "POST") {
    const body = await readParsedBody(req);
    const stage = Number(body.stage);
    if (Number.isNaN(stage)) return failAlert(res, "Invalid stage");
    db.portalStage = stage;
    if (body.applyToUserId && db.users[body.applyToUserId]) {
      db.users[body.applyToUserId].appStage = stage;
    }
    saveDB();
    return ok(res, { portalStage: db.portalStage }, { successAlert: `Portal stage set to ${stage}` });
  }

  if (apiPath === "/api/demo/user-stage" && method === "POST") {
    const body = await readParsedBody(req);
    const u = findUser(body.applicationId);
    if (!u) return failAlert(res, "User not found");
    if (body.appStage !== undefined) u.appStage = Number(body.appStage);
    if (body.statusId !== undefined) u.statusId = Number(body.statusId);
    if (body.statusMessage !== undefined) u.statusMessage = String(body.statusMessage);
    saveDB();
    return ok(res, { applicationId: u.applicationId, appStage: u.appStage, statusId: u.statusId }, { successAlert: "User stage updated" });
  }

  if (apiPath === "/api/demo/inbox" && method === "GET") {
    return ok(res, db.inbox);
  }

  if (apiPath === "/api/demo/reset" && method === "POST") {
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    db = createInitialDB();
    db.sessions = {};
    db.otps = {};
    ensureCandidateMedia(db);
    saveDB();
    return ok(res, { reset: true, portalStage: db.portalStage }, { successAlert: "Demo database reset to initial state" });
  }

  // ── Public Endpoints ──
  if (apiPath === "/api/public/ctoken" && method === "GET") {
    let ctoken = getCtoken(req);
    if (!ctoken) ctoken = crypto.randomBytes(16).toString("hex");
    return sendJSON(
      res,
      200,
      { stage: db.portalStage, captcha: db.captchaEnabled, uat: false, notice: [] },
      {
        "Set-Cookie": `C-token=${encodeURIComponent(ctoken)}; Path=/; SameSite=Lax`,
      }
    );
  }

  if (apiPath === "/api/public/captcha" && method === "GET") {
    let ctoken = getCtoken(req);
    const headers = {
      "Content-Type": "image/png",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    };
    const { expr, answer } = generateCaptchaExpr();
    if (!ctoken) ctoken = crypto.randomBytes(16).toString("hex");
    headers["Set-Cookie"] = [
      cookieHeader("C-token", encodeURIComponent(ctoken)),
      cookieHeader("C-proof", signCookie(answer)),
    ];
    const record = { expr, answer, createdAt: Date.now() };
    captchaStore.set(ctoken, record);
    lastCaptcha = record;
    const png = renderCaptchaPNG(expr);
    res.writeHead(200, headers);
    return res.end(png);
  }

  if (apiPath === "/api/public/countryCodes" && method === "GET") {
    return ok(res, master.isdCodes);
  }

  if (apiPath === "/api/public/login" && method === "POST") {
    const body = await readParsedBody(req);
    if (Number(db.portalStage) === 0) {
      return failAlert(res, "Portal is under scheduled maintenance.", {}, 1001, "/maintenance");
    }
    if (!checkCaptcha(req, body.captcha)) {
      return failAlert(res, "Invalid Captcha entered. Please try again.", {
        captcha: "Invalid Captcha",
      });
    }
    const user = findUser(body.username);
    if (!user || user.password !== String(body.password || "")) {
      return failAlert(res, "Invalid Enrollment ID / Email or Password.", {
        username: !user ? "Enrollment ID / Email not found" : "",
        password: user ? "Incorrect password" : "",
      });
    }
    const sid = crypto.randomBytes(24).toString("hex");
    db.sessions[sid] = user.applicationId;
    saveDB();
    return sendJSON(
      res,
      200,
      {
        status: 3000,
        data: user.applicationId,
        npage: "/home",
        error: { successAlert: "Login successful" },
      },
      {
        "Set-Cookie": [
          cookieHeader("GOAPS_SESSION", sid),
          cookieHeader("GOAPS_UID", signCookie(user.applicationId)),
        ],
      }
    );
  }

  if (apiPath === "/api/public/register" && method === "POST") {
    if (Number(db.portalStage) !== 1 && Number(db.portalStage) !== 3) {
      return failAlert(
        res,
        "New registration window is currently closed.",
        {},
        1001,
        "/login"
      );
    }
    const body = await readParsedBody(req);
    if (!checkCaptcha(req, body.captcha)) {
      return failAlert(res, "Invalid Captcha entered.", { captcha: "Invalid Captcha" });
    }
    const email = String(body.email || "").trim().toLowerCase();
    const mobileNo = String(body.mobileNo || "").trim();
    if (!email || !mobileNo || !body.firstName || !body.password) {
      return failAlert(res, "Please fill all required registration fields.");
    }
    if (body.password !== body.confirmPassword) {
      return failAlert(res, "Passwords do not match.", {
        confirmPassword: "Password mismatch",
      });
    }
    const dupEmail = Object.values(db.users).find(
      (u) => u.email.toLowerCase() === email
    );
    if (dupEmail) {
      return failAlert(res, "Email ID is already registered.", {
        email: "Email ID already registered",
      });
    }
    const dupMob = Object.values(db.users).find((u) => u.mobileNo === mobileNo);
    if (dupMob) {
      return failAlert(res, "Mobile number is already registered.", {
        mobileNo: "Mobile number already registered",
      });
    }

    db.nextSeq = (db.nextSeq || 1000) + 1;
    const appId = `G25REG${String(db.nextSeq).padStart(4, "0")}`;
    const newUser = defaultBaseApplication({
      applicationId: appId,
      password: String(body.password),
      firstName: String(body.firstName || "").trim(),
      middleName: String(body.middleName || "").trim(),
      lastName: String(body.lastName || "").trim(),
      applicantName:
        String(body.applicantName || "").trim() ||
        [body.firstName, body.middleName, body.lastName].filter(Boolean).join(" ").trim(),
      email,
      countryCode: body.countryCode || "+91",
      mobileNo,
      statusId: 0,
      statusMessage: "Registered successfully. Accept declaration and fill application form.",
      appStage: Number(db.portalStage) === 3 ? 3 : 2,
    });
    db.users[appId] = newUser;
    addInboxMessage(
      email,
      "GATE 2025 GOAPS Registration Successful",
      `Dear ${newUser.applicantName}, your GATE 2025 Enrollment ID is ${appId}. Keep it safe for login.`
    );
    saveDB();
    return ok(res, appId, {
      successMssg: `You have successfully registered! Your Enrollment ID is ${appId}. Use this Enrollment ID and password to log in.`,
      successAlert: `Registered successfully. Enrollment ID: ${appId}`,
    }, "/login");
  }

  if (apiPath === "/api/public/sendOTP" && method === "POST") {
    const body = await readParsedBody(req);
    if (!checkCaptcha(req, body.captcha)) {
      return failAlert(res, "Invalid Captcha entered.", { captcha: "Invalid Captcha" });
    }
    const user = findUser(body.username);
    if (!user || String(user.mobileNo) !== String(body.mobileNo || "").trim()) {
      return failAlert(res, "Enrollment ID/Email and Mobile Number do not match our records.", {
        username: !user ? "Candidate not found" : "",
        mobileNo: "Mobile number mismatch",
      });
    }
    const otp = String(100000 + Math.floor(Math.random() * 900000));
    db.otps[user.applicationId] = { ...(db.otps[user.applicationId] || {}), reset: otp };
    addInboxMessage(
      `${user.email} / ${user.mobileNo}`,
      "GATE 2025 Forgot Password OTP",
      `Enrollment ID: ${user.applicationId}. Use OTP ${otp} (or demo OTP 123456) to reset your password.`,
      otp
    );
    saveDB();
    return ok(res, null, {
      successAlert: `OTP sent to registered Email & Mobile (${otp}; demo OTP 123456 also accepted). Enrollment ID: ${user.applicationId}`,
    });
  }

  if (apiPath === "/api/public/resetPassword" && method === "POST") {
    const body = await readParsedBody(req);
    const user = findUser(body.username);
    if (!user) return failAlert(res, "Candidate not found.");
    if (!verifyOTPCode(user.applicationId, body.otp)) {
      return failAlert(res, "Invalid OTP entered.", { otp: "Invalid OTP" });
    }
    if (!body.password || body.password !== body.confirmPassword) {
      return failAlert(res, "Password and Confirm Password must match.", {
        confirmPassword: "Password mismatch",
      });
    }
    user.password = String(body.password);
    if (db.otps[user.applicationId]) delete db.otps[user.applicationId].reset;
    saveDB();
    return ok(
      res,
      null,
      { successAlert: "Password reset successfully. Please login." },
      "/login"
    );
  }

  // ── Protected Routes (/api/auth/*) ──
  const user = getSessionUser(req);
  if (!user) {
    return sendJSON(res, 401, {
      status: 401,
      data: null,
      error: { errAlert: "Session expired or unauthorized. Please login." },
    });
  }

  if (apiPath === "/api/auth/isLoggedIn" && method === "GET") {
    return ok(res, user.applicationId);
  }

  if (apiPath === "/api/auth/logout" && method === "GET") {
    const cookies = parseCookies(req);
    if (cookies.GOAPS_SESSION) {
      delete db.sessions[cookies.GOAPS_SESSION];
      saveDB();
    }
    return sendJSON(
      res,
      200,
      { status: 3000, data: null, error: { successAlert: "Logged out successfully." } },
      { "Set-Cookie": [
        cookieHeader("GOAPS_SESSION", "", 0),
        cookieHeader("GOAPS_UID", "", 0),
      ] }
    );
  }

  if (apiPath === "/api/auth/home" && method === "GET") {
    return ok(res, {
      applicationId: user.applicationId,
      applicantName: user.applicantName,
      email: user.email,
      mobileNo: user.mobileNo,
      emailVerified: Boolean(user.emailVerified),
      mobileVerified: Boolean(user.mobileVerified),
      statusId: user.statusId,
      statusMessage: user.statusMessage,
      appStage: user.appStage,
      gatePaper: user.gatePaper,
      gatePaper2: user.gatePaper2,
      noOfPapers: user.noOfPapers,
      paperChanged: Boolean(user.paperChanged),
      pwd: Boolean(user.pwd),
      visuallyImpaired: Boolean(user.visuallyImpaired),
      scribeFormFilled: Boolean(user.scribeFormFilled),
      compensatoryTimeAppendix1Uploaded: Boolean(user.compensatoryTimeAppendix1Uploaded),
      duphash: user.duphash,
    });
  }

  if (apiPath === "/api/auth/reSendEmailOTP" && method === "GET") {
    const otp = String(100000 + Math.floor(Math.random() * 900000));
    db.otps[user.applicationId] = { ...(db.otps[user.applicationId] || {}), email: otp };
    addInboxMessage(
      user.email,
      "GATE 2025 Email Verification OTP",
      `Your email verification OTP is ${otp} (demo OTP 123456 also accepted).`,
      otp
    );
    saveDB();
    return ok(res, null, {
      successEmailOtp: `OTP sent to ${user.email} (${otp} or 123456)`,
      successAlert: `Email OTP sent (${otp} or 123456). Check /demo Inbox.`,
    });
  }

  if (apiPath === "/api/auth/reSendMobOTP" && method === "GET") {
    const otp = String(100000 + Math.floor(Math.random() * 900000));
    db.otps[user.applicationId] = { ...(db.otps[user.applicationId] || {}), mobile: otp };
    addInboxMessage(
      user.mobileNo,
      "GATE 2025 Mobile Verification OTP",
      `Your mobile verification OTP is ${otp} (demo OTP 123456 also accepted).`,
      otp
    );
    saveDB();
    return ok(res, null, {
      successMobOtp: `OTP sent to ${user.mobileNo} (${otp} or 123456)`,
      successAlert: `Mobile OTP sent (${otp} or 123456). Check /demo Inbox.`,
    });
  }

  if (apiPath === "/api/auth/emailOTPVerify" && method === "GET") {
    if (!verifyOTPCode(user.applicationId, query.otp)) {
      return failAlert(res, "Invalid Email OTP", { emailOtp: "Invalid Email OTP" });
    }
    user.emailVerified = true;
    saveDB();
    return ok(res, true, {
      successEmailOtp: "Successfully verified",
      successAlert: "Email verified successfully",
    });
  }

  if (apiPath === "/api/auth/mobOTPVerify" && method === "GET") {
    if (!verifyOTPCode(user.applicationId, query.otp)) {
      return failAlert(res, "Invalid Mobile OTP", { mobOtp: "Invalid Mobile OTP" });
    }
    user.mobileVerified = true;
    saveDB();
    return ok(res, true, {
      successMobOtp: "Successfully verified",
      successAlert: "Mobile verified successfully",
    });
  }

  if (apiPath === "/api/auth/appDeclaration" && method === "POST") {
    user.declarationAccepted = true;
    if (Number(user.statusId) === 0) {
      user.statusId = 10;
      user.statusMessage = "Declaration accepted. Application form in progress.";
    }
    saveDB();
    return ok(
      res,
      user.statusId,
      { successAlert: "Declaration accepted. Proceeding to application form." },
      "/applicationFiling"
    );
  }

  if (apiPath === "/api/auth/application" && method === "GET") {
    return ok(res, buildApplicationPayload(user, false));
  }

  // ── Master Data Lookups ──
  if (apiPath === "/api/auth/getPapers") return ok(res, master.paperList);
  if (apiPath === "/api/auth/getSubPapers") {
    return ok(res, master.subPaperList[query.id] || []);
  }
  if (apiPath === "/api/auth/getPapers2") {
    return ok(res, master.paperComboList[query.id] || []);
  }
  if (apiPath === "/api/auth/getExamCity1") return ok(res, master.examCitiesList);
  if (apiPath === "/api/auth/getExamCity2") {
    return ok(
      res,
      master.examCitiesList.filter((c) => String(c[0]) !== String(query.city1 || ""))
    );
  }
  if (apiPath === "/api/auth/getExamCity3") {
    return ok(
      res,
      master.examCitiesList.filter(
        (c) =>
          String(c[0]) !== String(query.city1 || "") &&
          String(c[0]) !== String(query.city2 || "")
      )
    );
  }
  if (apiPath === "/api/auth/getDisabledExamCities") return ok(res, {});
  if (apiPath === "/api/auth/getCountryCode") return ok(res, master.countryCodeList);
  if (apiPath === "/api/auth/getCountryId") return ok(res, master.countryIdList);
  if (apiPath === "/api/auth/getDisabilityList") return ok(res, master.disabiltyList);
  if (apiPath === "/api/auth/getPwdCategoryList") return ok(res, master.pwdCategoryList);
  if (apiPath === "/api/auth/getIdProof") return ok(res, master.idProofList);
  if (apiPath === "/api/auth/getParentRelation") return ok(res, master.parentRelationList);
  if (apiPath === "/api/auth/getCategoryList") return ok(res, master.categoryList);
  if (apiPath === "/api/auth/getStateList") return ok(res, master.stateList);
  if (apiPath === "/api/auth/getDegree") return ok(res, master.degreeList);
  if (apiPath === "/api/auth/getDegreeDiscpl") return ok(res, master.degreeDisciplineList);
  if (apiPath === "/api/auth/getQualCompletionYear") return ok(res, master.degreeCompletedYearList);
  if (apiPath === "/api/auth/getQualYearToBeCompleted") {
    return ok(res, master.degreeWillCompleteList[query.id] || ["2025", "2026", "2027"]);
  }
  if (apiPath === "/api/auth/getSourceInfoList") return ok(res, master.sourceInfoList);

  // ── Application Save / Submit / Final Submit ──
  const mergeAppFields = (body) => {
    if (!body || typeof body !== "object") return;
    const allowed = [
      "noOfPapers",
      "gatePaper",
      "gateSubpaper",
      "gatePaper2",
      "gateSubpaper2",
      "examCountry",
      "examCity1",
      "examCity2",
      "examCity3",
      "firstName",
      "middleName",
      "lastName",
      "applicantName",
      "dobDay",
      "dobMonth",
      "dobYear",
      "gender",
      "nationality",
      "nationalityValue",
      "category",
      "pwd",
      "disability",
      "pwdCategory",
      "pwdPercent",
      "pwdUDID",
      "dyslexic",
      "compensatoryTime",
      "visuallyImpaired",
      "staircaseAbility",
      "permAddressCountry",
      "permAddressState",
      "idProof",
      "idProofNo",
      "parentName",
      "parentRelation",
      "nationalityParent",
      "nationalityParentValue",
      "parentMobileCountryCode",
      "parentMobileNumber",
      "corrAddrCountry",
      "corrAddrState",
      "corrAddrLine1",
      "corrAddrLine2",
      "corrAddrLine3",
      "corrAddrCity",
      "corrAddrPincode",
      "qualifyingDegree",
      "disciplineOfQualifyingDegree",
      "degreeCompleted",
      "yearOfQualifyingDegree",
      "collegeCountry",
      "qualDegreeState",
      "qualDegreeCity",
      "qualRegistrationNo",
      "collegePinCode",
      "collegeName",
      "universityName",
      "sourceOfInformation",
      "otherSourceOfInfoText",
      "eSign",
      "acceptedDecl",
    ];
    for (const k of allowed) {
      if (body[k] !== undefined) {
        if (
          k === "pwd" ||
          k === "dyslexic" ||
          k === "compensatoryTime" ||
          k === "visuallyImpaired" ||
          k === "staircaseAbility" ||
          k === "degreeCompleted"
        ) {
          user[k] = body[k] === true || body[k] === "true";
        } else if (k === "noOfPapers") {
          user[k] = Number(body[k]) || 1;
        } else if (
          k === "gateSubpaper" ||
          k === "gatePaper2" ||
          k === "gateSubpaper2" ||
          k === "disability" ||
          k === "pwdCategory"
        ) {
          user[k] = !body[k] || body[k] === "-1" ? "" : body[k];
        } else {
          user[k] = body[k];
        }
      }
    }
    if (body.dobDay && body.dobMonth && body.dobYear && body.dobDay !== "-1") {
      user.dob = `${String(body.dobDay).padStart(2, "0")}-${String(body.dobMonth).padStart(2, "0")}-${body.dobYear}`;
    }
    user.gateSubPaper = user.gateSubpaper || "";
    user.gateSubPaper2 = user.gateSubpaper2 || "";
    user.appFee = computeApplicationFee(user, db.portalStage);
  };

  if (apiPath === "/api/auth/saveApplication" && method === "POST") {
    const body = await readParsedBody(req);
    mergeAppFields(body);
    saveDB();
    return ok(res, buildApplicationPayload(user, false), {
      successAlert: "Application details saved successfully.",
    });
  }

  if (apiPath === "/api/auth/submitApplicationForm" && method === "POST") {
    const body = await readParsedBody(req);
    mergeAppFields(body);
    saveDB();
    return ok(res, buildApplicationPayload(user, false), {
      successAlert: "Application details validated. Review and submit declaration.",
    });
  }

  if (apiPath === "/api/auth/finalSubmit" && method === "POST") {
    const body = await readParsedBody(req);
    mergeAppFields(body);
    if (!user.photographUploaded || !user.signatureUploaded || !user.photoIdUploaded) {
      return failAlert(
        res,
        "Please upload Photograph, Signature, and Valid Photo ID before final submission.",
        {
          photographUploaded: !user.photographUploaded ? "Upload Photograph" : "",
          signatureUploaded: !user.signatureUploaded ? "Upload Signature" : "",
          photoIdUploaded: !user.photoIdUploaded ? "Upload Photo ID PDF" : "",
        }
      );
    }
    user.statusId = 12; // Submitted, awaiting fee payment
    user.appFee = computeApplicationFee(user, db.portalStage);
    user.statusMessage = `Application submitted successfully. Fee due: INR ${user.appFee}.00. Click Make Payment.`;
    user.pendingAction = {
      type: "APPLICATION_FEE",
      label: "GATE 2025 Application Fee",
      feeAmount: user.appFee,
    };
    saveDB();
    return ok(
      res,
      buildApplicationPayload(user, false),
      { successAlert: "Application submitted! Redirecting to payment." },
      "/payment"
    );
  }

  // ── Multipart File Uploads ──
  const uploadMap = {
    "/api/auth/file/uploadPhotograph": { field: "photograph", key: "photo", flag: "photographUploaded", msg: "Photograph uploaded successfully" },
    "/api/auth/file/uploadSign": { field: "signature", key: "sign", flag: "signatureUploaded", msg: "Signature uploaded successfully" },
    "/api/auth/file/uploadPhotoID": { field: "photoId", key: "photoId", flag: "photoIdUploaded", msg: "Photo ID uploaded successfully" },
    "/api/auth/file/uploadCategoryCert": { field: "categoryCert", key: "categoryCert", flag: "categoryCertUploaded", msg: "Category Certificate uploaded" },
    "/api/auth/file/uploadPwDCert": { field: "pwdCert", key: "pwdCert", flag: "pwdCertUploaded", msg: "PwD Certificate uploaded" },
    "/api/auth/file/uploadPwDUDIDCert": { field: "pwdUDIDCert", key: "pwdUDIDCert", flag: "pwdUDIDUploaded", msg: "UDID Certificate uploaded" },
    "/api/auth/file/uploadDyslexicCert": { field: "dyslexicCert", key: "dyslexicCert", flag: "dyslexicCertUploaded", msg: "Dyslexia Certificate uploaded" },
    "/api/auth/file/uploadAppendixI": { field: "appendix1", key: "appendix1", flag: "compensatoryTimeAppendix1Uploaded", msg: "Appendix-I uploaded" },
    "/api/auth/file/uploadScribePhoto": { field: "photograph", key: "scribephoto", flag: "scribePhotoPath", msg: "Scribe photograph uploaded" },
    "/api/auth/file/uploadScribeSign": { field: "signature", key: "scribesign", flag: "scribeSignPath", msg: "Scribe signature uploaded" },
    "/api/auth/file/uploadScribePhotoId": { field: "photoId", key: "scribephotoId", flag: "scribePhotoIdPath", msg: "Scribe Photo ID uploaded" },
    "/api/auth/file/uploadScribeAppendix1": { field: "appendix1", key: "scribeappendix1", flag: "scribeAppendixIPath", msg: "Scribe Appendix-I uploaded" },
    "/api/auth/file/uploadScribeAppendix2": { field: "appendix2", key: "scribeappendix2", flag: "scribeAppendixIIPath", msg: "Scribe Appendix-II uploaded" },
    "/api/auth/file/rectifyPhotograph": { field: "photograph", key: "photo", flag: "photographUploaded", msg: "Rectified photograph uploaded" },
    "/api/auth/file/rectifySign": { field: "signature", key: "sign", flag: "signatureUploaded", msg: "Rectified signature uploaded" },
    "/api/auth/file/rectifyPhotoID": { field: "photoId", key: "photoId", flag: "photoIdUploaded", msg: "Rectified Photo ID uploaded" },
    "/api/auth/file/rectifyCategoryCert": { field: "categoryCert", key: "categoryCert", flag: "categoryCertUploaded", msg: "Rectified Category Certificate uploaded" },
    "/api/auth/file/rectifyPwDCert": { field: "pwdCert", key: "pwdCert", flag: "pwdCertUploaded", msg: "Rectified PwD Certificate uploaded" },
    "/api/auth/file/rectifyDyslexicCert": { field: "dyslexicCert", key: "dyslexicCert", flag: "dyslexicCertUploaded", msg: "Rectified Dyslexia Certificate uploaded" },
    "/api/auth/file/rectifyPwdUDID": { field: "pwdUDIDCert", key: "pwdUDIDCert", flag: "pwdUDIDUploaded", msg: "Rectified UDID uploaded" },
    "/api/auth/file/rectifyCTUploadAppendix1": { field: "appendix1", key: "appendix1", flag: "compensatoryTimeAppendix1Uploaded", msg: "Rectified Appendix-I uploaded" },
    "/api/auth/file/rectifyScribePhoto": { field: "photograph", key: "scribephoto", flag: "scribePhotoPath", msg: "Rectified scribe photo uploaded" },
    "/api/auth/file/rectifyScribeSign": { field: "signature", key: "scribesign", flag: "scribeSignPath", msg: "Rectified scribe signature uploaded" },
    "/api/auth/file/rectifyScribePhotoId": { field: "photoId", key: "scribephotoId", flag: "scribePhotoIdPath", msg: "Rectified scribe photo ID uploaded" },
    "/api/auth/file/rectifyScribeAppendix1": { field: "appendix1", key: "scribeappendix1", flag: "scribeAppendixIPath", msg: "Rectified scribe Appendix-I uploaded" },
    "/api/auth/file/rectifyScribeAppendix2": { field: "appendix2", key: "scribeappendix2", flag: "scribeAppendixIIPath", msg: "Rectified scribe Appendix-II uploaded" },
    "/api/auth/file/changeNameDoc": { field: "changeNameDoc", key: "changeNameDoc", flag: "changeNameDocUploaded", msg: "Supporting document uploaded" },
    "/api/auth/file/changeDobDoc": { field: "changeDobDoc", key: "changeDobDoc", flag: "changeDobDocUploaded", msg: "DOB supporting document uploaded" },
    "/api/auth/file/changeCategoryCert": { field: "categoryCert", key: "categoryCert", flag: "categoryCertUploaded", msg: "Category Certificate updated" },
    "/api/auth/file/changePwdCert": { field: "pwdCert", key: "pwdCert", flag: "pwdCertUploaded", msg: "PwD Certificate updated" },
    "/api/auth/file/changePwdUDIDCert": { field: "pwdUDIDCert", key: "pwdUDIDCert", flag: "pwdUDIDUploaded", msg: "PwD UDID updated" },
    "/api/auth/file/changeDyslexicCert": { field: "dyslexicCert", key: "dyslexicCert", flag: "dyslexicCertUploaded", msg: "Dyslexic Certificate updated" },
    "/api/auth/file/contestAnsKeyDoc": { field: "doc", key: "contestAnsKeyDoc", flag: "supportingDocUploaded", msg: "Justification PDF uploaded" },
  };

  if (uploadMap[apiPath] && method === "POST") {
    const spec = uploadMap[apiPath];
    const buf = await readRawBody(req);
    const parts = parseMultipart(req, buf);
    const filePart = parts.find((p) => p.name === spec.field) || parts[0];
    if (!filePart || !filePart.data || filePart.data.length === 0) {
      return failAlert(res, "No file received.", { [spec.flag]: "Please select a valid file" });
    }
    saveUserUpload(user, spec.key, filePart);
    if (spec.flag.startsWith("scribe") && spec.flag !== "scribeFormFilled") {
      if (!user.scribeInfo) user.scribeInfo = {};
      user.scribeInfo[spec.flag] = true;
    } else if (spec.flag !== "supportingDocUploaded") {
      user[spec.flag] = true;
    }
    saveDB();
    return ok(res, true, { successAlert: spec.msg });
  }

  // ── Previews & Certificate/Document Downloads ──
  if (apiPath === "/api/auth/file/preview" && method === "GET") {
    const type = String(query.type || "photo").toLowerCase();
    const keyMap = {
      photo: "photo",
      sign: "sign",
      scribephoto: "scribephoto",
      scribesign: "scribesign",
    };
    const rec = user.uploadedFiles[keyMap[type] || type];
    const candidates = rec
      ? [
          path.join(UPLOAD_DIR, rec.relPath),
          path.join(MEDIA_DIR, rec.relPath),
          path.join(BUNDLED_DATA, "media", rec.relPath),
          path.join(BUNDLED_DATA, "uploads", rec.relPath),
        ]
      : [];
    const found = candidates.find((file) => fs.existsSync(file));
    if (found) {
      const data = fs.readFileSync(found);
      res.writeHead(200, { "Content-Type": rec.contentType || "image/jpeg", "Cache-Control": "no-store" });
      return res.end(data);
    }
    const png = type.includes("sign")
      ? renderDemoSignPNG(type.includes("scribe"))
      : renderDemoPhotoPNG(type.includes("scribe"));
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    return res.end(png);
  }

  if (apiPath === "/api/auth/file/dlCert" && method === "GET") {
    const type = String(query.type || "document");
    const safeType = type.replace(/[^A-Za-z0-9_-]/g, "") || "document";
    const safeCode = String(query.code || query.regId || "").replace(/[^A-Za-z0-9_-]/g, "");
    const suffixMap = {
      dlQP: "questionPaper",
      dlAK: "answerKey",
    };
    const namedSuffix = suffixMap[safeType];
    const downloadName =
      namedSuffix && safeCode
        ? `${user.applicationId}-${safeCode}-${namedSuffix}.pdf`
        : `${user.applicationId}_${safeType}.pdf`;
    const disposition = namedSuffix ? "attachment" : "inline";
    if (safeType === "response") {
      const responsePdf = path.join(ROOT_DIR, "docs", "CE25S87401406-response.pdf");
      if (fs.existsSync(responsePdf)) {
        const data = fs.readFileSync(responsePdf);
        res.writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="CE25S87401406-response.pdf"`,
          "Content-Length": data.length,
        });
        return res.end(data);
      }
    }
    const rec = user.uploadedFiles[type] || (safeCode ? user.uploadedFiles[`${safeType}_${safeCode}`] : null);
    if (rec && fs.existsSync(path.join(UPLOAD_DIR, rec.relPath))) {
      const data = fs.readFileSync(path.join(UPLOAD_DIR, rec.relPath));
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${downloadName}"`,
      });
      return res.end(data);
    }
    const pdf =
      safeType === "dlQP"
        ? generatePDF({
            title: `GATE 2025 - MASTER QUESTION PAPER`,
            subtitle: `Candidate: ${user.applicantName} (${user.applicationId})`,
            lines: [
              { heading: "Master Question Paper Record" },
              { label: "Enrollment ID", value: user.applicationId },
              { label: "Registration Number", value: safeCode || "N/A" },
              { label: "Candidate Name", value: user.applicantName },
              { label: "Paper", value: lookupLabel(master.paperList, user.gatePaper) },
              "Demo placeholder PDF generated by GOAPS 2025 Clone (official papers are hosted at gate2025.iitr.ac.in/question-papers.html).",
            ],
            footer: `GOAPS 2025 | ${user.applicationId} | ${safeCode || safeType}`,
          })
        : safeType === "dlAK"
          ? generatePDF({
              title: `GATE 2025 - ANSWER KEY`,
              subtitle: `Candidate: ${user.applicantName} (${user.applicationId})`,
              lines: [
                { heading: "Answer Key Record" },
                { label: "Enrollment ID", value: user.applicationId },
                { label: "Registration Number", value: safeCode || "N/A" },
                { label: "Candidate Name", value: user.applicantName },
                { label: "Paper", value: lookupLabel(master.paperList, user.gatePaper) },
                "Demo placeholder PDF generated by GOAPS 2025 Clone (official answer keys are hosted at gate2025.iitr.ac.in/question-papers.html).",
              ],
              footer: `GOAPS 2025 | ${user.applicationId} | ${safeCode || safeType}`,
            })
          : generatePDF({
              title: `GATE 2025 - ${type.toUpperCase()}`,
              subtitle: `Candidate: ${user.applicantName} (${user.applicationId})`,
              lines: [
                { heading: "Uploaded Document Record" },
                { label: "Document Type", value: type },
                { label: "Enrollment ID", value: user.applicationId },
                { label: "Candidate Name", value: user.applicantName },
                { label: "Paper", value: lookupLabel(master.paperList, user.gatePaper) },
                "Verified placeholder / response sheet / certificate PDF generated by GOAPS 2025 Demo.",
              ],
              footer: `GOAPS 2025 | ${user.applicationId} | ${type}`,
            });
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="${downloadName}"`,
    });
    return res.end(pdf);
  }

  if (apiPath === "/api/auth/file/dlApplicationForm" && method === "GET") {
    const bundled = path.join(ROOT_DIR, "data", "docs", "MANOJ_KUMAR_AGURU_GATE2025_Application.pdf");
    if (user.applicationId === "R154E46" && fs.existsSync(bundled)) {
      const data = fs.readFileSync(bundled);
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="MANOJ_KUMAR_AGURU_GATE2025_Application.pdf"`,
        "Content-Length": data.length,
      });
      return res.end(data);
    }
    const pdf = buildApplicationPDF(user);
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="GATE2025_Application_${user.applicationId}.pdf"`,
    });
    return res.end(pdf);
  }

  if (apiPath === "/api/auth/file/dlAdmitCard" && method === "GET") {
    const regId = String(query.regId || "CE25S87401406").replace(/[^A-Za-z0-9_-]/g, "") || "CE25S87401406";
    const bundled = path.join(ROOT_DIR, "data", "docs", "CE25S87401406_AdmitCard_1.pdf");
    if (user.applicationId === "R154E46" && fs.existsSync(bundled)) {
      const data = fs.readFileSync(bundled);
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${regId}_AdmitCard_1.pdf"`,
        "Content-Length": data.length,
      });
      return res.end(data);
    }
    const pdf = buildAdmitCardPDF(user, query.regId);
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="GATE2025_AdmitCard_${query.regId || user.applicationId}.pdf"`,
    });
    return res.end(pdf);
  }

  if (apiPath === "/api/auth/file/dlScoreCard" && method === "GET") {
    const pdf = buildScoreCardPDF(user, query.regId);
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="GATE2025_ScoreCard_${query.regId || user.applicationId}.pdf"`,
    });
    return res.end(pdf);
  }

  // ── Payments & Gateway Redirect ──
  if (
    (apiPath === "/api/auth/payment/prePayment" ||
      apiPath === "/api/auth/payment/prePaymentCommon") &&
    method === "GET"
  ) {
    let fee = user.pendingAction
      ? user.pendingAction.feeAmount
      : Number(user.statusId) === 34
      ? user.partialFee || 900
      : Number(user.statusId) === 50 && Number(user.appStage) === 32
      ? 500
      : computeApplicationFee(user, db.portalStage);
    const label = user.pendingAction
      ? user.pendingAction.label
      : Number(user.statusId) === 50 && Number(user.appStage) === 32
      ? "GATE 2025 Scorecard Fee"
      : "GATE 2025 Application Fee";
    return ok(res, {
      applicationId: user.applicationId,
      applicantName: user.applicantName,
      appFee: fee,
      paymentTypeName: label,
      duphash: user.duphash,
    });
  }

  if (
    (apiPath === "/api/auth/payment/paymentRequest" ||
      apiPath === "/api/auth/payment/paymentRequestCommon") &&
    method === "POST"
  ) {
    const body = await readParsedBody(req);
    if (!checkCaptcha(req, body.captcha)) {
      return failAlert(res, "Invalid Captcha entered.", { captcha: "Invalid Captcha" });
    }
    const pending = user.pendingAction || {
      type:
        Number(user.statusId) === 50 && Number(user.appStage) === 32
          ? "SCORE_CARD"
          : Number(user.statusId) === 34
          ? "PARTIAL_PAYMENT"
          : "APPLICATION_FEE",
      label:
        Number(user.statusId) === 50 && Number(user.appStage) === 32
          ? "GATE 2025 Scorecard Fee"
          : "GATE 2025 Application Fee",
      feeAmount:
        Number(user.statusId) === 50 && Number(user.appStage) === 32
          ? 500
          : Number(user.statusId) === 34
          ? user.partialFee || 900
          : computeApplicationFee(user, db.portalStage),
      payload: null,
    };
    db.nextTxSeq = (db.nextTxSeq || 10000) + 1;
    const txId = `G25TX${db.nextTxSeq}`;
    db.transactions[txId] = {
      txId,
      applicationId: user.applicationId,
      amount: pending.feeAmount,
      actionType: pending.type,
      label: pending.label,
      payload: pending.payload || null,
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    saveDB();
    return ok(res, `/goapsbe/mock-gateway|GATE2025ACCESS|${txId}`);
  }

  if (apiPath === "/api/auth/payment/paymentRedirectCommon" && method === "POST") {
    const body = await readParsedBody(req);
    const txId = body.txId || body.encRequest;
    const tx = db.transactions[txId];
    if (!tx || tx.applicationId !== user.applicationId) {
      res.writeHead(302, { Location: "/postPayment" });
      return res.end();
    }
    const status = String(body.status || "SUCCESS").toUpperCase();
    const mode = body.mode || "UPI";
    tx.status = status;
    if (status === "SUCCESS") {
      applyTransactionSuccess(user, tx, mode);
    } else {
      user.lastPayment = {
        paymentReceived: false,
        gatewayTransactionRefNo: tx.txId,
        gatewayBankRefNo: "-",
        feeAmount: String(tx.amount),
        applicantName: user.applicantName,
        applicationId: user.applicationId,
        paymentTypeName: tx.label,
        gatewayPaymentStatus: "Failure",
        updatedVia: mode,
        transactionDate: new Date().toISOString(),
      };
    }
    saveDB();
    res.writeHead(302, { Location: "/postPayment" });
    return res.end();
  }

  if (apiPath === "/api/auth/payment/getPostPayment" && method === "GET") {
    if (!user.lastPayment) {
      return failAlert(res, "No recent payment transaction found.", {}, 1001, "/home");
    }
    return ok(res, user.lastPayment);
  }

  if (apiPath === "/api/auth/partialPayment" && method === "GET") {
    user.pendingAction = {
      type: "PARTIAL_PAYMENT",
      label: "GATE 2025 Balance Fee",
      feeAmount: user.partialFee || 900,
    };
    saveDB();
    return ok(res, null, { successAlert: "Proceed to balance payment" }, "/payment");
  }

  if (apiPath === "/api/auth/scoreCardPayment" && method === "GET") {
    user.pendingAction = {
      type: "SCORE_CARD",
      label: "GATE 2025 Scorecard Fee",
      feeAmount: 500,
    };
    saveDB();
    return ok(res, null, { successAlert: "Proceed to scorecard payment" }, "/payment");
  }

  // ── Defects Rectification ──
  if (apiPath === "/api/auth/getDefects" && method === "GET") {
    if (Number(user.statusId) !== 25 && Number(user.statusId) !== 26) {
      return failAlert(res, "No active defects found.", {}, 1001, "/home");
    }
    const grouped = { S: [] };
    for (const d of user.defects || []) {
      const k = String(d.defectId || "").split("-")[0];
      if (!k) continue;
      if (k.startsWith("S")) {
        grouped.S.push(d);
      } else {
        if (!grouped[k]) grouped[k] = [];
        grouped[k].push(d);
      }
    }
    return ok(res, {
      applicant: buildApplicationPayload(user, false),
      defects: grouped,
    });
  }

  if (apiPath === "/api/auth/submitDefects" && method === "POST") {
    const body = await readParsedBody(req);
    mergeAppFields(body);
    user.defects = [];
    user.statusId = 13;
    user.appStage = 11;
    user.statusMessage = "Defects rectified and re-submitted successfully.";
    saveDB();
    return ok(
      res,
      true,
      { successAlert: "Defects rectified and submitted successfully!" },
      "/home"
    );
  }

  // ── Add / Change Paper & Edit Data ──
  if (apiPath === "/api/auth/addPaperII" && method === "POST") {
    const body = await readParsedBody(req);
    if (!body.gatePaper2 || body.gatePaper2 === "-1") {
      return failAlert(res, "Select GATE Paper 2.", { gatePaper2: "Select GATE Paper 2" });
    }
    const fee = computeAddPaperFee(user, db.portalStage);
    user.pendingAction = {
      type: "ADD_PAPER",
      label: `Add Second GATE Paper (${body.gatePaper2})`,
      feeAmount: fee,
      payload: {
        gatePaper2: body.gatePaper2,
        gateSubpaper2: body.gateSubpaper2 || "-1",
      },
    };
    saveDB();
    return ok(res, null, { successAlert: "Proceed to payment to add second paper." }, "/payment");
  }

  if (apiPath === "/api/auth/changePaperII" && method === "POST") {
    const body = await readParsedBody(req);
    if (!body.gatePaper2 || body.gatePaper2 === "-1") {
      return failAlert(res, "Select GATE Paper 2.", { gatePaper2: "Select GATE Paper 2" });
    }
    user.gatePaper2 = body.gatePaper2;
    user.gateSubpaper2 = body.gateSubpaper2 || "-1";
    user.gateSubPaper2 = user.gateSubpaper2;
    user.paperChanged = true;
    user.statusMessage = `Second GATE Paper changed to ${user.gatePaper2}.`;
    saveDB();
    return ok(
      res,
      buildApplicationPayload(user, false),
      { successAlert: `Paper-2 successfully updated to ${user.gatePaper2}.` },
      "/home"
    );
  }

  if (apiPath === "/api/auth/changeNameReq" && method === "POST") {
    const body = await readParsedBody(req);
    const fullName =
      body.applicantName ||
      [body.firstName, body.middleName, body.lastName].filter(Boolean).join(" ").trim();
    user.pendingAction = {
      type: "CHANGE_NAME",
      label: "Change Candidate Name Fee",
      feeAmount: 500,
      payload: {
        firstName: body.firstName || user.firstName,
        middleName: body.middleName ?? "",
        lastName: body.lastName ?? "",
        applicantName: fullName,
      },
    };
    saveDB();
    return ok(res, null, { successAlert: "Name change request saved. Proceed to fee payment." }, "/payment");
  }

  if (apiPath === "/api/auth/changeDobReq" && method === "POST") {
    const body = await readParsedBody(req);
    user.pendingAction = {
      type: "CHANGE_DOB",
      label: "Change Date of Birth Fee",
      feeAmount: 500,
      payload: {
        dobDay: body.dobDay,
        dobMonth: body.dobMonth,
        dobYear: body.dobYear,
      },
    };
    saveDB();
    return ok(res, null, { successAlert: "DOB change request saved. Proceed to fee payment." }, "/payment");
  }

  if (apiPath === "/api/auth/changePaperReq" && method === "POST") {
    const body = await readParsedBody(req);
    user.pendingAction = {
      type: "CHANGE_PAPER",
      label: "Change GATE Paper Fee",
      feeAmount: 500,
      payload: {
        gatePaper: body.gatePaper,
        gateSubpaper: body.gateSubpaper || "-1",
        gatePaper2: body.gatePaper2 || user.gatePaper2,
        gateSubpaper2: body.gateSubpaper2 || "-1",
      },
    };
    saveDB();
    return ok(res, null, { successAlert: "Paper change request saved. Proceed to fee payment." }, "/payment");
  }

  if (apiPath === "/api/auth/changeCityReq" && method === "POST") {
    const body = await readParsedBody(req);
    user.pendingAction = {
      type: "CHANGE_CITY",
      label: "Change Examination City Fee",
      feeAmount: 500,
      payload: {
        examCity1: body.examCity1,
        examCity2: body.examCity2,
        examCity3: body.examCity3,
      },
    };
    saveDB();
    return ok(res, null, { successAlert: "Exam city change request saved. Proceed to fee payment." }, "/payment");
  }

  if (apiPath === "/api/auth/changePersonalDetails1Req" && method === "POST") {
    const body = await readParsedBody(req);
    user.pendingAction = {
      type: "CHANGE_PERSONAL_1",
      label: "Change Category / PwD Details Fee",
      feeAmount: 500,
      payload: {
        category: body.category || user.category,
        pwd: body.pwd === true || body.pwd === "true",
        disability: body.disability || "-1",
        pwdCategory: body.pwdCategory || "-1",
        pwdPercent: body.pwdPercent || "",
        pwdUDID: body.pwdUDID || "",
        dyslexic: body.dyslexic === true || body.dyslexic === "true",
        compensatoryTime: body.compensatoryTime === true || body.compensatoryTime === "true",
        visuallyImpaired: body.visuallyImpaired === true || body.visuallyImpaired === "true",
        staircaseAbility: body.staircaseAbility === true || body.staircaseAbility === "true",
      },
    };
    saveDB();
    return ok(res, null, { successAlert: "Category/PwD change request saved. Proceed to fee payment." }, "/payment");
  }

  if (apiPath === "/api/auth/changePersonalDetails2Req" && method === "POST") {
    const body = await readParsedBody(req);
    mergeAppFields(body);
    saveDB();
    return ok(res, buildApplicationPayload(user, false), {
      successAlert: "Personal & Correspondence details updated successfully.",
    });
  }

  if (apiPath === "/api/auth/changeQualDegreeDetailsReq" && method === "POST") {
    const body = await readParsedBody(req);
    mergeAppFields(body);
    saveDB();
    return ok(res, buildApplicationPayload(user, false), {
      successAlert: "Qualifying degree details updated successfully.",
    });
  }

  // ── Scribe & Compensatory Time ──
  if (apiPath === "/api/auth/getScribeInfo" && method === "GET") {
    return ok(res, user.scribeInfo || null);
  }

  if (apiPath === "/api/auth/scribeForm" && method === "POST") {
    const body = await readParsedBody(req);
    user.scribeInfo = { ...(user.scribeInfo || {}), ...body };
    user.visuallyImpaired = body.scribeRequired === "true" || body.scribeRequired === true;
    user.scribeFormFilled = true;
    saveDB();
    return ok(res, user.scribeInfo, {
      successAlert: "Scribe declaration submitted successfully.",
    }, "/home");
  }

  if (apiPath === "/api/auth/submitAppendixI" && method === "POST") {
    const body = await readParsedBody(req);
    const val = typeof body === "object" && body !== null ? body.compensatoryTime : body;
    user.compensatoryTime = val === true || val === "true";
    user.compensatoryTimeAppendix1Uploaded = true;
    saveDB();
    return ok(res, true, {
      successAlert: "Compensatory time preference and Appendix-I submitted successfully.",
    }, "/home");
  }

  // ── Admit Card, Responses, Contest Answer Key, Results ──
  if (apiPath === "/api/auth/getAdmitCard" && method === "GET") {
    const cards =
      user.admitCards && user.admitCards.length
        ? user.admitCards
        : [
            {
              registrationId: `${user.gatePaper || "CS"}25S16040001`,
              gatePaper: user.gatePaper || "CS",
              gateSubpaper: "",
              session: "1",
              valid: true,
              examDate: "Saturday, 01 February 2025",
              centreName: lookupLabel(master.examCitiesList, user.examCity1),
            },
          ];
    return ok(res, cards);
  }

  if (apiPath === "/api/auth/getApplicantResponses" && method === "GET") {
    return ok(res, user.responses || []);
  }

  if (apiPath === "/api/auth/getContestAnsKey" && method === "GET") {
    return ok(res, user.contestedQuestions || []);
  }

  if (apiPath === "/api/auth/addContestAnsKey" && method === "POST") {
    const body = await readParsedBody(req);
    const reqId = Number(body.requestId || 0);
    if (!body.gatePaperId || !body.questionId || body.questionId === "-1") {
      return failAlert(res, "Select Paper and Question Number.");
    }
    if (reqId > 0) {
      const idx = (user.contestedQuestions || []).findIndex(
        (q) => Number(q.requestId) === reqId
      );
      if (idx !== -1) {
        user.contestedQuestions[idx] = {
          ...user.contestedQuestions[idx],
          ...body,
          requestId: reqId,
        };
        saveDB();
        return ok(res, user.contestedQuestions[idx], {
          successAlert: "Contested question updated.",
        });
      }
    }
    db.nextContestId = (db.nextContestId || 0) + 1;
    const item = {
      applicationId: user.applicationId,
      requestId: db.nextContestId,
      gatePaperId: String(body.gatePaperId),
      questionId: String(body.questionId),
      contestText: String(body.contestText || ""),
      supportingDocUploaded: Boolean(body.supportingDocUploaded),
      paymentReceived: false,
    };
    if (!user.contestedQuestions) user.contestedQuestions = [];
    user.contestedQuestions.push(item);
    saveDB();
    return ok(res, item, { successAlert: "Question added to challenge list." });
  }

  if (apiPath === "/api/auth/deleteContestAnsKey" && method === "POST") {
    const body = await readParsedBody(req);
    const reqId = Number(typeof body === "object" && body !== null ? body.requestId : body);
    user.contestedQuestions = (user.contestedQuestions || []).filter(
      (q) => Number(q.requestId) !== reqId
    );
    saveDB();
    return ok(res, true, { successAlert: "Contested question deleted." });
  }

  if (apiPath === "/api/auth/contestAnsKeySubmit" && method === "POST") {
    const unpaid = (user.contestedQuestions || []).filter((q) => !q.paymentReceived);
    if (unpaid.length === 0) {
      return failAlert(res, "Add at least one unpaid question challenge first.");
    }
    user.pendingAction = {
      type: "CONTEST_ANS_KEY",
      label: `Answer Key Challenge Fee (${unpaid.length} Question${unpaid.length > 1 ? "s" : ""})`,
      feeAmount: unpaid.length * 500,
    };
    saveDB();
    return ok(
      res,
      null,
      { successAlert: `Proceed to pay INR ${unpaid.length * 500} for ${unpaid.length} challenged question(s).` },
      "/payment"
    );
  }

  if (apiPath === "/api/auth/getResult" && method === "GET") {
    return ok(res, user.results || []);
  }

  return sendJSON(res, 404, {
    status: 404,
    error: { errAlert: `Unknown GOAPS API endpoint: ${apiPath}` },
  });
}

// ─── HTTP Server ─────────────────────────────────────────────────────────────
async function handleIncoming(req, res) {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);
    const query = Object.fromEntries(parsedUrl.searchParams.entries());

    // Mock gateway form target (supports both POST form submission and GET fallback from Next router.push)
    if (pathname.startsWith("/goapsbe/mock-gateway")) {
      const user = getSessionUser(req);
      if (!user) {
        res.writeHead(302, { Location: "/login" });
        return res.end();
      }
      let txId = query.txId || query.encRequest || "";
      if (req.method.toUpperCase() === "POST") {
        const body = await readParsedBody(req);
        txId = body.encRequest || body.txId || txId;
      } else if (pathname.includes("|")) {
        txId = pathname.split("|").pop() || txId;
      }
      const tx = db.transactions[txId];
      if (!tx) {
        res.writeHead(302, { Location: "/home" });
        return res.end();
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(renderMockGatewayHTML(tx, user));
    }

    // Backend API routes
    if (pathname.startsWith("/goapsbe/api/")) {
      return await handleAPI(req, res, pathname, query);
    }

    // Static Next.js frontend serving
    let relPath = pathname === "/" ? "/index.html" : pathname;
    if (relPath === "/paymentCommon") relPath = "/payment.html";
    if (!path.extname(relPath)) {
      const htmlCandidate = path.join(ROOT_DIR, relPath.replace(/^\/+/, "") + ".html");
      if (fs.existsSync(htmlCandidate) && fs.statSync(htmlCandidate).isFile()) {
        relPath = relPath + ".html";
      }
    }

    const safePath = path.normalize(path.join(ROOT_DIR, relPath));
    if (!safePath.startsWith(ROOT_DIR + path.sep) && safePath !== ROOT_DIR) {
      res.writeHead(403);
      return res.end("Forbidden");
    }

    // Never serve server source or db directly over HTTP static
    if (
      relPath.startsWith("/data/") ||
      relPath.startsWith("/lib/") ||
      relPath === "/server.js" ||
      relPath === "/package.json"
    ) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(fs.readFileSync(path.join(ROOT_DIR, "404.html")));
    }

    if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      });
      return fs.createReadStream(safePath).pipe(res);
    }

    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    return fs.createReadStream(path.join(ROOT_DIR, "404.html")).pipe(res);
  } catch (err) {
    console.error("Server error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: 500, error: { errAlert: err.message } }));
    }
  }
}

if (require.main === module) {
  const server = http.createServer(handleIncoming);
  const PORT = Number(process.env.PORT || 3000);
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`GOAPS 2025 Clone running on http://localhost:${PORT}`);
  });
}

module.exports.handleIncoming = handleIncoming;
