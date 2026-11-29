# 1. Vision and Paradigm Shift

Traditional workflow-based automation tools maintain a continuous bond between the designed flowchart and the platform hosting it: on every request, a central engine reads the flowchart and interprets it step by step. This project instead adopts a native compilation paradigm, cleanly separating the design phase from the execution phase.

Once the workflow is completed, the agent is transformed into an independent native program. From that moment on, the agent no longer requires the presence of the software used to create it and can be moved, copied, and launched on any machine chosen by the user.

| Dimension | Central Execution Platforms | Native Compilation Model |
| --- | --- | --- |
| **Execution Location** | Bound to the platform environment or a dedicated orchestrator server. | Free: local computer, enterprise server, virtual machine, or edge device. |
| **Operating Mode** | The workflow is dynamically interpreted on every single execution. | The workflow is translated and consolidated into a ready-to-run native executable. |
| **Host Requirements** | Requires runtime environments, libraries, and supporting services pre-installed. | No prerequisites: the package embeds everything it needs within itself. |
| **Autonomy** | Dependent on the operational continuity of the authoring environment. | Fully self-sufficient, portable, and runnable even in isolated networks. |
