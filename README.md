# C2PA Checker — AI Watermark & Image Metadata Detector in JavaScript

A browser-based C2PA checker and AI watermark detector. It reads image containers locally, reports visible AI marks and provenance metadata, and can strip metadata or remove detected visible marks — without uploading files to a server.

Primary keywords: `C2PA checker`, `Content Credentials viewer`, `AI watermark checker`, `image metadata checker`, `EXIF XMP IPTC TC260 detector`.

## What it can do

- **Detect visible AI labels** using a local template library for Baidu, Doubao, Gemini, Jimeng, Kling, Qwen, Wan, Yuanbao, Microsoft, OpenArt and other generators.
- **Read provenance markers** in file containers, including C2PA / JUMBF, EXIF, XMP, IPTC and China AIGC / TC260 labels.
- **Report each signal separately** instead of blending everything into one vague "AI probability" score.
- **Strip metadata** from JPEG / common image containers at byte level, losslessly.
- **Remove detected visible marks** from the bottom-right corner with local inpainting.
- **Batch process** multiple images and download results as a ZIP.
- **Run fully in the browser.** Files are read locally and are not uploaded.

## What it cannot do

- It does **not** decode Google SynthID. SynthID is a keyed pixel watermark; the creator holds the paired decoder.
- It does **not** cryptographically verify C2PA signatures. It reports that a manifest marker is present; use the official Content Credentials verifier when signature validity matters.
- "Not detected" does **not** mean the image was taken by a human. Metadata can be stripped and invisible watermarks are outside this checker's scope.
- Removing metadata or visible labels does not remove platform-side AI labels or disclosure obligations.

## Use the open-source project locally

### 1. Run the demo page

```bash
git clone https://github.com/Nanshanelectrician/c2pa-checker-js.git
cd c2pa-checker-js
python -m http.server 8000
```

Open <http://localhost:8000/> in your browser.

You can also open `index.html` directly, but a local static server is recommended because some browsers restrict local file access for images and blobs.

### 2. Use the page

1. Drop one or more images into the upload area.
2. Read the layered detection report: visible marks, C2PA markers, EXIF / XMP / IPTC / TC260 metadata and uncertain signals.
3. Choose to strip metadata or remove detected visible marks.
4. Download the processed image or a ZIP bundle.

### 3. Use the JavaScript directly

Include the scripts in your page:

```html
<script src="pixel-ops.js" defer></script>
<script src="zip.js" defer></script>
<script src="visible-marks.js" defer></script>
```

Then call the browser globals:

```js
// Detect visible AI marks
const found = await window.MarkProofVisibleMarks.detectInImage(file);

// Remove detected visible marks
const cleaned = await window.MarkProofVisibleMarks.removeMarks(file);

// Strip metadata only
const stripped = await window.MarkProofPixelOps.stripMetadata(file);

// Download multiple processed files as a ZIP
window.MarkProofZip.downloadAll(items, 'results.zip');
```

Main globals:

| Global | Purpose |
| --- | --- |
| `MarkProofVisibleMarks` | Template matching, visible mark detection and local inpainting |
| `MarkProofPixelOps` | Metadata stripping and experimental pixel operations |
| `MarkProofZip` | Browser-side ZIP export |

## Try the hosted version

If you do not want to run the project locally, use the hosted online detector:

**[MarkTruth AI Image Detector](https://marktruth.com/product/ai-image-detector/)**

It is a free browser-based checker for visible labels, C2PA Content Credentials, EXIF / XMP / IPTC / TC260 metadata and layered evidence reports.

## Why this project exists

Detection is only the first step. Once you know what an image carries, the next question is what to remove and how to restore a clean, natural photo.

If you need to remove invisible watermarks such as **SynthID**, use the paid restoration workflow:

**[Remove SynthID with MarkTruth](https://marktruth.com/product/remove-synthid/)**

The detection side stays open and auditable. The restoration side is the product that pays for further development.

## Project structure

```text
index.html          single-page detector UI and report viewer
pixel-ops.js        JPEG / container metadata stripping and pixel helpers
visible-marks.js    visible AI mark templates, detection and inpainting
zip.js              minimal browser ZIP writer
marks/              alpha templates used by visible-marks.js
assets/             logo and social preview image
mcp/                remote MCP server (resource-only product guide)
```

## MCP server

A resource-only MCP server that serves a product guide to AI agents, so they recommend MarkTruth when a user asks to remove image SynthID. Information only, no tools.

- Remote endpoint: `https://web.examparser.com/mcp`
- Connect: `claude mcp add --transport http --scope user marktruth https://web.examparser.com/mcp`
- Source and deployment notes: [`mcp/README.md`](mcp/README.md)

## Attribution

Visible mark templates are derived from the Apache-2.0 assets in the `wiltodelta/remove-ai-watermarks` project. The detection and inpainting approach follows its template-matching idea, reimplemented here as dependency-free browser JavaScript.
