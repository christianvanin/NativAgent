<div align="center">

<img src="src-tauri/icons/icon.png" alt="NativAgent Logo" width="84" height="84" />

# NativAgent

**Visual AI Agent Compiler and Local Workflow Studio**

[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Rust](https://img.shields.io/badge/Rust-Backend-000000?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Go Sandbox](https://img.shields.io/badge/Go-Sandboxed_Runtime-00ADD8?style=for-the-badge&logo=go&logoColor=white)](https://go.dev/)

[Overview](#overview) | [Architecture](#architecture) | [Current Capabilities](#current-capabilities) | [Project Structure](#project-structure) | [Getting Started](#getting-started) | [Documentation](#documentation)

</div>

---

## Overview

NativAgent is a desktop studio for designing, testing, and compiling AI agent workflows visually.

Instead of binding agents to a cloud orchestrator, NativAgent separates visual design from runtime execution:

1. **Visual Design** — Build workflows on an interactive pan-and-zoom flowchart canvas by connecting prompt inputs, local AI models, skills, logic branches, variables, and sandboxed code blocks.
2. **Local Execution & Chat** — Test workflows immediately with the built-in Chat window, real-time execution tracking, streaming model thinking, and local Ollama inference.
3. **Native Compilation (Target)** — Compile the workflow graph, schemas, and runtime contracts into a self-contained native executable with zero external dependencies.

| Dimension | Traditional Workflow Platforms | NativAgent |
| :--- | :--- | :--- |
| **Execution Location** | Bound to a central cloud orchestrator | Local machine, server, VM, or edge device |
| **Operating Mode** | Interpreted dynamically per request | Designed for native, self-contained compilation |
| **AI Runtime** | External API required | Built-in local Ollama + Hugging Face GGUF support |
| **Privacy & Control** | Dependent on external uptime and services | Offline-capable and fully local |

---

## Architecture

```mermaid
flowchart LR
    A["Visual Flowchart Editor<br/>Nodes, Prompts & Schemas"] --> B["Static Validation<br/>Types & Graph Integrity"]
    B --> C["Workflow Normalization<br/>Ordered Execution Graph"]
    C --> D["Contract Crystallization<br/>Embedded Schemas & Skills"]
    D --> E["Native Mini-Server<br/>Autonomous Executable"]

    style A fill:#282c34,stroke:#4d78cc,color:#d8dade
    style B fill:#282c34,stroke:#5b5d63,color:#d8dade
    style C fill:#282c34,stroke:#5b5d63,color:#d8dade
    style D fill:#282c34,stroke:#5b5d63,color:#d8dade
    style E fill:#191b20,stroke:#4d78cc,color:#d8dade
```

---

## Current Capabilities

- **Desktop Shell (`src-tauri/`)**
  - Custom frameless Tauri v2 desktop window with unified Slate Charcoal dark UI.
  - Automatic Go runtime provisioning (`go_runtime.rs`) and sandboxed Go execution (`run_go_sandbox`).
  - Integrated Ollama runtime (`ollama_runtime.rs`) with Hugging Face GGUF catalog, quantization picker, model management, and token/thinking streaming.
  - Native Windows File Explorer integration (Per-Monitor DPI aware) for selecting project paths and `.skill` / `.md` / `.txt` files.

- **Visual Flowchart Editor (`src/flowchart/`)**
  - Interactive node-and-edge canvas with pan, zoom, undo/redo, copy/paste, and `.nagent` project persistence.
  - Contextual floating attach menu next to selected nodes for attach-only blocks (`Models List`, `Project Path`, `Variabile`).
  - Continuous and step-by-step (`F10`) workflow execution engine (`workflowRunner.ts`).

- **Modular Block System (`blocks/`)**
  - `local-ai` — Local Hugging Face / Ollama inference with `thinking` and mandatory `skill` inputs.
  - `skill` — Loads `.skill`, `.md`, or `.txt` instruction files enforced as system rules on `AI Locale`.
  - `models-list` — Attachable model and sub-model router on `Prompt Utente`.
  - `project-path` — Attachable local project/file path selector synced with the Chat window.
  - `code-executor` — Embedded Go code editor and sandboxed execution.
  - `json-forge` — Structured JSON builder from attached variables.
  - `text` — Template text composer with variable interpolation.
  - `variable` — Local and global flow variables.

- **AI Chat Window (`chat.html`, `src/chat/`)**
  - Project-grouped conversation sidebar (`noproject` fallback, pinning, relative timestamps, and deletion).
  - Live execution progress with incrementing timer, active block trail, and streaming model thinking.
  - Model selector and project path picker synchronized with the flowchart.

---

## Project Structure

```text
NativAgent/
├── blocks/                  # Modular block extensions (manifest + implementation)
│   ├── code-executor/       # Go sandbox code execution
│   ├── json-forge/          # Structured JSON builder
│   ├── local-ai/            # Local AI inference node
│   ├── models-list/         # Attachable model router
│   ├── project-path/        # Attachable project/file path selector
│   ├── skill/               # Skill file loader (.skill, .md, .txt)
│   ├── text/                # Template text block
│   └── variable/            # Flow variable block
├── docs/                    # Conceptual specification (7-part architecture)
├── src/                     # Frontend (TypeScript + Vite)
│   ├── chat/                # AI Chat window view
│   ├── flowchart/           # Canvas, nodes, edges, palette, runner, project I/O
│   └── styles/              # Modular CSS (theme, chat, canvas, nodes, sidebar, topbar)
├── src-tauri/               # Native backend (Rust + Tauri v2)
│   ├── src/
│   │   ├── lib.rs           # Tauri commands, Go sandbox & native file pickers
│   │   ├── go_runtime.rs    # Automatic Go toolchain setup
│   │   ├── ollama_runtime.rs# Local Ollama runtime & streaming inference
│   │   └── os_terminal.rs   # OS terminal integration
│   ├── Cargo.toml
│   └── tauri.conf.json
├── chat.html
├── index.html
├── local-models.json
├── package.json
└── vite.config.ts
```

---

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+ recommended)
- [Rust & Cargo](https://www.rust-lang.org/tools/install)
- [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)

### Development

```bash
git clone https://github.com/christianvanin/NativAgent.git
cd NativAgent
npm install
npm run tauri dev
```

### Build

```bash
# Type-check and build frontend
npm run build

# Build desktop application bundle
npm run tauri build
```

---

## Documentation

Full conceptual specification in [`docs/`](./docs/README.md):

1. [Vision and Paradigm Shift](./docs/01-vision-and-paradigm.md)
2. [Visual Editor Conceptual Model](./docs/02-visual-editor.md)
3. [Theoretical Compilation Process](./docs/03-compilation-process.md)
4. [Functional Anatomy of the Compiled Mini-Server](./docs/04-mini-server-anatomy.md)
5. [Operational Lifecycle](./docs/05-operational-lifecycle.md)
6. [Scope and Conceptual Boundaries](./docs/06-scope-and-boundaries.md)
7. [Project Persistence & Custom File Extension](./docs/07-project-file-format.md)

---

<div align="center">
<sub>Maintained by <a href="https://github.com/christianvanin">christianvanin</a></sub>
</div>
