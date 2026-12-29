# GOAPS 2025 Portal — End-to-End Full-Stack Clone (`goaps.iitr.ac.in`)

Complete pixel-perfect frontend & zero-dependency Node.js backend clone of the **GATE 2025 GOAPS Application Portal** organised by **IIT Roorkee**.

## Highlights
- **Pixel-identical Frontend**: All 19 compiled Next.js pages (`/` / `login`, `register`, `home`, `applicationFiling`, `payment`, `postPayment`, `viewApplication`, `rectifyDefects`, `addPaper`, `changeData`, `changePaper`, `compensatoryTime`, `scribeDeclaration`, `contestAnsKey`, `resendOTP`, `maintenance`, `error`, `logout`) + `_next/static` chunks & branding assets.
- **Full 106-Endpoint Backend (`/goapsbe/api/*`)**: Implements every API path defined in the GOAPS bundle—authentication, captcha generation (`110x40` PNG arithmetic challenge), registration, OTP verification, 5-tab application form with live lookup dropdowns, binary `multipart/form-data` file uploads & image previews, dynamic A4 PDF generation (Application Summary, Admit Card, Scorecard, Certificates), defect rectification, PwD Scribe & Appendix-I workflows, answer-key contesting, and an interactive CCAvenue-style `/goapsbe/mock-gateway` payment simulator.
- **Zero External NPM Dependencies**: Runs on plain Node.js `>=18` using built-in modules (`http`, `fs`, `path`, `crypto`, `zlib`).

## Quick Start
```bash
npm start
# or
PORT=3000 node server.js
```
Open:
- GOAPS Portal: `http://localhost:3000/login`
- Demo Control Center (stage switcher, OTP inbox, reset): `http://localhost:3000/demo`

## Pre-Seeded Demo Accounts
All pre-seeded accounts use password: **`Gate@2025`** (universal demo OTP **`123456`** or real generated OTP in `/demo`).

| Enrollment ID | Status / Stage | Flow Coverage |
|---|---|---|
| `G25NEW0001` | Stage `2`, Status `0` | Declaration → Email/Mobile OTP → 5-Tab Form → Uploads → Payment |
| `G25DEF0002` | Stage `4`, Status `25` | Defect Rectification (Photo & Category Certificate re-upload) |
| `G25EDIT0003` | Stage `11`, Status `30` | PwD Candidate: Edit Data, Add Paper II, Scribe Form, Appendix-I |
| `G25CHG0004` | Stage `11`, Status `30` | Two-Paper Candidate: Change Paper II (Free window) & Edit Data |
| `G25RES0005` | Stage `32`, Status `50` | Admit Card PDF, Responses Modal, Contest Key, Results & Scorecard |
| `R268K80` | Stage `32`, Status `50` | Screenshot-matched `CE` Result View (`manojaguru68@gmail.com` / `Manoj@123`) |
