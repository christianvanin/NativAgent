<div align="center">

<img src="src-tauri/icons/icon.png" alt="NativAgent Logo" width="88" height="88" />

# NativAgent

**Design AI agents visually. Compile them into autonomous, zero-dependency native mini-servers.**

[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Rust](https://img.shields.io/badge/Rust-Backend-000000?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Go Sandbox](https://img.shields.io/badge/Go-Sandboxed_Runtime-00ADD8?style=for-the-badge&logo=go&logoColor=white)](https://go.dev/)

[The Goal](#-the-goal) • [How It Works](#-how-it-works) • [Current Status](#-current-status) • [Project Structure](#-project-structure) • [Getting Started](#-getting-started) • [Documentation](#-documentation)

</div>

---

## 🎯 The Goal

**NativAgent is a Visual AI Agent Compiler.**

Most workflow and AI agent builders act as a **permanent central orchestrator**: every time your agent runs, the platform reads your flowchart and interprets it step by step inside its own environment. If the platform goes down, changes pricing, or isn't installed on a target machine, your agent stops working.

**NativAgent flips this paradigm by separating design from execution:**

1. **Design visually** on an interactive flowchart canvas — connect cognitive AI nodes, logic/control branches, variables, and code execution blocks.
2. **Compile natively** — once your workflow is ready, NativAgent's goal is to compile the entire graph, prompt contracts, and output schemas into a **single, self-contained native mini-server executable**.
3. **Run anywhere** — copy that executable to a laptop, enterprise server, VM, edge device, or air-gapped network and launch it with **zero external runtime dependencies** and **no link back to the editor**.

| Dimension | Traditional Workflow Platforms | NativAgent (Native Compilation Model) |
| :--- | :--- | :--- |
| **Execution Location** | Bound to the platform or a central orchestrator server | **Anywhere:** local machine, server, VM, or edge device |
| **Operating Mode** | Flowchart is dynamically interpreted on every request | Workflow is **compiled** into a ready-to-run native binary |
| **Host Requirements** | Requires pre-installed runtimes, libraries, and services | **Zero prerequisites:** everything is embedded in the package |
| **Autonomy & Privacy** | Dependent on the authoring platform's uptime | **100% self-sufficient**, portable, and offline/air-gap capable |

---

## ⚙️ How It Works

```mermaid
flowchart LR
    A["🎨 Visual Flowchart Editor<br/>Nodes, Prompts & Schemas"] --> B["🔍 Static Validation<br/>Check types & graph integrity"]
    B --> C["📐 Workflow Normalization<br/>Ordered execution graph"]
    C --> D["🔒 Contract Crystallization<br/>Embedded output schemas"]
    D --> E["📦 Native Mini-Server<br/>Autonomous Executable"]

    style A fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style B fill:#1e293b,stroke:#818cf8,color:#f8fafc
    style C fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style D fill:#1e293b,stroke:#c084fc,color:#f8fafc
    style E fill:#0f172a,stroke:#22c55e,color:#f8fafc
```

### Anatomy of the Compiled Mini-Server (Target Architecture)
- **Integrated Execution Engine:** Runs the exact designed workflow natively without an external interpreter.
- **Programmatic API Endpoint:** Exposes a local or network interface so external apps can send requests and receive schema-validated responses.
- **Embedded Local Console:** Built-in UI for direct interaction, test inputs, and node-level inspection.
- **External Runtime Config:** API keys, listening port, and local model endpoints are read at launch — swap credentials or move the binary without recompiling.

---

## 🚧 Current Status

NativAgent is in **active early development**. Here is what is currently implemented in this repository:

- **Desktop Application Shell (`src-tauri/`)**
  - Built with **Tauri v2** and **Rust**, featuring a custom frameless window (`decorations: false`).
  - Automatic **Go runtime provisioning** (`go_runtime.rs`) and **sandboxed Go code execution** (`run_go_sandbox` in `lib.rs`).
  - Integrated OS terminal helpers (`os_terminal.rs`).
- **Visual Flowchart Editor (`src/flowchart/`)**
  - Interactive node-and-edge canvas (`FlowchartCanvas.ts`, `edgeRenderer.ts`, `nodeFactory.ts`).
  - Extensible block palette & registry (`blocksPalette.ts`, `blockRegistry.ts`, `nativeBlocks.ts`).
  - Attached variables system (`attachedVariables.ts`) and embedded code editor panel (`codeEditorPanel.ts`).
  - Workflow execution runner (`workflowRunner.ts`) and project file serialization (`projectFile.ts`).
- **Modular Block Definitions (`blocks/`)**
  - Manifest-driven blocks for `variable` and `code-executor`.
- **Conceptual Specification (`docs/`)**
  - Full 7-part architectural specification defining the compiler, mini-server anatomy, and project file format.
- **In Progress:** The full native mini-server compilation pipeline (wired to the **Compile** trigger in the top bar) and cognitive AI node execution.

---

## 📁 Project Structure

```text
NativAgent/
├── blocks/                  # Modular node definitions (manifest + implementation)
│   ├── code-executor/       # Go sandbox code execution block
│   └── variable/            # Flow variable block
├── docs/                    # Conceptual specification & architecture docs
├── src/                     # Frontend (TypeScript + Vite)
│   ├── flowchart/           # Canvas, nodes, edges, palette, runner, project I/O
│   ├── styles/              # Modular CSS (theme, canvas, nodes, sidebar, topbar)
│   ├── main.ts              # App entry point & Tauri event bindings
│   └── windowControls.ts    # Custom window titlebar controls
├── src-tauri/               # Native backend (Rust + Tauri v2)
│   ├── src/
│   │   ├── lib.rs           # Tauri commands & Go sandbox runner
│   │   ├── go_runtime.rs    # Automatic Go toolchain setup
│   │   └── os_terminal.rs   # OS terminal integration
│   ├── Cargo.toml
│   └── tauri.conf.json
├── index.html
├── package.json
└── vite.config.ts
```

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+ recommended)
- [Rust & Cargo](https://www.rust-lang.org/tools/install)
- [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS

### Run in Development Mode

```bash
# 1. Clone the repository
git clone https://github.com/christianvanin/NativAgent.git
cd NativAgent

# 2. Install frontend dependencies
npm install

# 3. Launch the Tauri desktop app in development mode
npm run tauri dev
```

### Other Useful Commands

```bash
# Run only the Vite frontend dev server
npm run dev

# Type-check and build the frontend bundle
npm run build
```

---

## 📚 Documentation

Explore the full conceptual specification in [`docs/`](./docs/README.md):

1. [Vision and Paradigm Shift](./docs/01-vision-and-paradigm.md)
2. [Visual Editor Conceptual Model](./docs/02-visual-editor.md)
3. [Theoretical Compilation Process](./docs/03-compilation-process.md)
4. [Functional Anatomy of the Compiled Mini-Server](./docs/04-mini-server-anatomy.md)
5. [Operational Lifecycle](./docs/05-operational-lifecycle.md)
6. [Scope and Conceptual Boundaries](./docs/06-scope-and-boundaries.md)
7. [Project Persistence & Custom File Extension](./docs/07-project-file-format.md)

---

<div align="center">
<sub>Built by <a href="https://github.com/christianvanin">christianvanin</a></sub>
</div>
