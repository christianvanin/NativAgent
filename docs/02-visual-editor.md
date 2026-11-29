# 2. Visual Editor Conceptual Model

The design environment provides an interactive canvas where the user models agent behavior by connecting logical units (nodes) via directed connections. Each node exposes an extensible configuration panel that allows adding specific options without burdening simpler use cases.

## 2.1 Workflow Node Taxonomy

- **Input Nodes (Trigger & Input):** Define the starting point of the agent and declare initial data expected from the outside, such as a text message, structured request, or custom parameters.
- **Cognitive Processing Nodes (AI):** Represent reasoning steps delegated to language models, where collected data is analyzed, synthesized, or transformed.
- **Logic & Control Nodes:** Govern information routing through conditional branches, alternative path selection, multi-result aggregation, and error handling.
- **Output Nodes (Final Output):** Establish the definitive result returned by the agent upon completing execution back to the user or caller system.

## 2.2 Modular Prompt Engineering

Within each cognitive node, instruction definition is not reduced to a single static text field, but functions as a modular composer where the user can add or remove options based on requirements:

- **Dynamic Flow Variables:** Guided insertion of data coming from initial input or results produced by preceding nodes, creating an explicit information chain.
- **Role and Behavior Modules:** Sections toggleable on demand to specify agent identity, communication tone, operating rules, explicit constraints, and reference examples.
- **Model Control Parameters:** Selection of cognitive model (remote or local) and optional addition of constraints on creativity, response length, maximum timeouts, and retry attempts.
- **Context Pre-Processing:** Optional rules automatically applied to data before sending to the model, such as text sanitization, size truncation, or contextual enrichment.

## 2.3 Option-Configurable Output Structure

Each node can define not only what the model must produce, but also the format in which it must return it. The editor provides a progressive output structure builder:

- **Format Selection:** Capability to choose between free discursive text, formatted text, or a data structure organized into distinct fields.
- **Progressive Field Addition:** The user can add individual entries to the output structure, defining their identifier name, value type (text, number, boolean, list, or nested sub-structure), and semantic description of expected content.
- **Validity Constraints:** Additional options to mark a field as required, restrict allowed values to a predefined list, or assign a default fallback value.
- **Downstream Flow Propagation:** All fields added to a node's output structure immediately become available as typed data in subsequent nodes, allowing precise logical conditions to be built on individual attributes.
