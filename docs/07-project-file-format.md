# 7. Project Persistence & Custom File Extension

To allow users to save their work, close the application, and resume editing at any time—including directly from the operating system's file explorer—NativAgent defines a dedicated, self-contained project file format and cross-platform file association model.

> **Scope Note:** This document defines the conceptual and architectural structure only. Implementation in the editor and Tauri backend will follow this specification.

## 7.1 Custom File Extension

- **Proposed Extension:** `.nagent` (MIME type: `application/x-nativagent`)
- **Encoding:** UTF-8 JSON (human-readable, diff-friendly for version control, and easy to migrate across versions).
- **Icon & Identity:** Registered with the OS so `.nagent` files display the NativAgent document icon in File Explorer (Windows), Finder (macOS), and Linux file managers.

## 7.2 Project File Schema (`.nagent`)

A `.nagent` file captures the complete design-time state of an agent flowchart so that reopening it restores the exact workspace:

```json
{
  "formatVersion": "1.0.0",
  "project": {
    "id": "uuid-v4",
    "name": "Customer Support Agent",
    "createdAt": "2026-11-24T22:00:00Z",
    "updatedAt": "2026-11-24T23:45:00Z"
  },
  "viewport": {
    "panX": 0,
    "panY": 0,
    "zoom": 1
  },
  "graph": {
    "nodes": [
      {
        "id": "node-1",
        "type": "input",
        "title": "User Message",
        "position": { "x": 120, "y": 180 },
        "config": {}
      }
    ],
    "edges": [
      {
        "id": "edge-1",
        "sourceNodeId": "node-1",
        "sourcePort": "out",
        "targetNodeId": "node-2",
        "targetPort": "in"
      }
    ]
  }
}
```

### Schema Versioning & Integrity

- **`formatVersion`:** Enables forward-compatible migrations when new node capabilities or fields are introduced in future versions of NativAgent.
- **Atomic Saves:** Writes go to a temporary sibling file (e.g., `<name>.nagent.tmp`) and are atomically renamed over the target file so an unexpected crash or power loss never corrupts an existing project.

## 7.3 File Explorer Integration (Cross-Platform)

To support opening a project by double-clicking a `.nagent` file in the OS file explorer, Tauri's bundle `fileAssociations` configuration registers the extension across all three desktop platforms:

| Platform | Registration Mechanism | How the File Path Reaches the App |
| --- | --- | --- |
| **Windows** | Installer (NSIS/MSI) registers `.nagent` in Windows Registry (`HKCU\Software\Classes`). | Passed as a CLI argument (`std::env::args()`) on launch. |
| **macOS** | `Info.plist` (`CFBundleDocumentTypes` & `UTExportedTypeDeclarations`) inside the `.app` bundle. | Delivered via Tauri's `RunEvent::Opened { urls }` event. |
| **Linux** | `.desktop` entry (`MimeType=application/x-nativagent;`) and `shared-mime-info` XML definition. | Passed as a CLI argument (`%u` / `%f`) on launch. |

### Cold Start vs. Already Running Instance

1. **Cold Start:** When the app launches from File Explorer, the backend checks startup arguments (Windows/Linux) or the initial `Opened` event (macOS) and emits the file path to the frontend once the UI is ready.
2. **Warm Start (Single Instance):** If NativAgent is already open and the user double-clicks another `.nagent` file, a single-instance handler forwards the new path to the active window instead of spawning a duplicate process (prompting to save if the current project has unsaved changes).

## 7.4 Project Lifecycle (Open, Resume, Close)

1. **New Project:** Initializes an empty graph, resets `viewport` to `(0, 0, 1)`, clears the active file path, and marks the state as clean.
2. **Open & Resume:**
   - Triggered via File Explorer double-click, an **Open** button in the top bar (native file picker filtered to `*.nagent`), or drag-and-drop onto the workspace.
   - Validates `formatVersion`, loads all `nodes` and `edges`, and restores `viewport` (`panX`, `panY`, `zoom`) so the user resumes exactly where they left off.
3. **Dirty State Tracking:** Any node creation, movement, edit, or connection marks the project as modified (`isDirty = true`), reflected in the top bar title (e.g., `ProjectName *`).
4. **Save / Save As:**
   - **Save:** Writes directly to the active `.nagent` path (or falls back to **Save As** if the project has never been saved).
   - **Save As:** Opens the native save dialog defaulting to `.nagent` and updates the active project path.
5. **Close Project / Close Window:**
   - **Close Project:** Checks `isDirty`. If unsaved changes exist, prompts **Save**, **Discard**, or **Cancel**; then clears the canvas and resets the active file path.
   - **Close Window:** Intercepts the window close request when `isDirty` is true, showing the same confirmation prompt before exiting.
