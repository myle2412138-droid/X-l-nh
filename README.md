# Mini Photo Editor

Minimal web photo editor (vanilla JS + Canvas2D) served by a dependency‑free Node static server. Works well when tunneled via ngrok.

Features
- Open local image (no upload)
- Pan/zoom (mouse, wheel)
- Brush/Eraser non‑destructive mask (soft edges)
- Crop tool (rect)
- Adjustments: Brightness, Contrast, Saturation
- Undo/Redo, PNG export

Run (Windows/Unix)
1. Install Node.js 16+.
2. In this folder, run:
   - `node server.js`
   - The app serves on `http://localhost:3000`.
3. Expose with ngrok:
   - `ngrok http 3000`
   - Open the ngrok HTTPS URL in your browser.

Notes
- All editing happens in the browser; no server processing.
- Large images may be slow on low‑end devices; reduce resolution if needed.
- History is capped at 25 steps to save memory.

Keyboard Shortcuts
- Hand: `H`
- Brush: `B`
- Eraser: `E`
- Crop: `C`
- Undo: `Ctrl+Z`
- Redo: `Ctrl+Y`

"# X-l-nh" 
"# X-l-nh" 
