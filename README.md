# AI Voice Receptionist

Answers missed and after-hours calls for auto repair shops through Vapi and emails structured call notes.

Built by Divine Iweajunwa with **Claude Code** and **n8n**.

## How it works

Vapi answers missed and after-hours calls. This workflow is its **server URL**:
- **tool calls**: opening hours and open-now check per shop, shop facts (fees, payment, warranty, towing), appointment requests saved as *requested* (never confirmed bookings) and callback messages
- **safety words** (brakes failed, smoke, stranded...) mark the request urgent and email the shop at once
- **end of call**: Claude writes structured call notes (caller, vehicle, issue, urgency, follow-up); staff get an email with notes, transcript and recording link; if Claude fails they still get the transcript
- **every night**: transcripts and recording links older than the retention period are removed; summaries stay

One workflow serves many shops: each Vapi phone number maps to a shop in **Settings**.

## Flow

Pink steps start the workflow. Orange steps use AI.

```mermaid
flowchart TD
  n1(["Vapi server URL"]):::trigger
  n2(["Run by hand"]):::trigger
  n3["Sample calls"]
  n4["Settings"]
  n5["Create requests table"]
  n6["Create calls table"]
  n7["Read Vapi message"]
  n8{"Message type"}
  n9["Run tools"]
  n10["Answer Vapi"]
  n11["Requests to save"]
  n12["Save request"]
  n13["Staff alerts"]
  n14["Gmail: alert staff"]
  n15["Acknowledge"]
  n16["Ask Claude for call notes"]
  n17["Claude: write call notes"]:::ai
  n18["Build call record"]
  n19["Gmail: call summary to staff"]
  n20["Call row"]
  n21["Save call"]
  n22(["Every night"]):::trigger
  n23["Redaction values"]
  n24["Remove old transcripts"]
  n25["Vapi assistant setup (copy into Vapi)"]
  n1 --> n4
  n1 --> n7
  n2 --> n3
  n3 --> n4
  n3 --> n7
  n4 --> n5
  n5 --> n6
  n7 --> n8
  n8 --> n9
  n8 --> n15
  n8 --> n16
  n8 --> n15
  n9 --> n10
  n9 --> n11
  n9 --> n13
  n11 --> n12
  n13 --> n14
  n16 --> n17
  n17 --> n18
  n18 --> n19
  n18 --> n20
  n20 --> n21
  n22 --> n4
  n22 --> n23
  n23 --> n24
  classDef trigger fill:#fde8e4,stroke:#ea4b71,color:#1f1f1f
  classDef ai fill:#f6e7d8,stroke:#d97757,color:#1f1f1f
```

## Connections it needs

| Credential | n8n type | Used by |
| --- | --- | --- |
| Vapi server secret (X-Vapi-Secret) | Header Auth | Vapi server URL |
| Gmail (client account) | Gmail OAuth2 | Gmail: alert staff, Gmail: call summary to staff |
| Claude API key (x-api-key) | Header Auth | Claude: write call notes |

## Setup

1. Download [`workflow.json`](workflow.json).
2. In n8n, create a new workflow, open the **⋯** menu and choose **Import from file**.
3. Open each step that is missing a credential and choose your own.
4. Open the **Settings** step and replace the sample company details, ids and limits.
5. Use the **Run by hand** trigger to start it with a sample call.
6. Check the results, then switch the workflow on.

**What to prepare:** Header Auth credential `X-Vapi-Secret` (same secret in Vapi), Claude key (`x-api-key`), Gmail. Paste the **Vapi assistant setup** output into Vapi. **Run by hand** replays a sample call. A ready-made assistant is in [`vapi-assistant.json`](vapi-assistant.json).

The workflow was built on n8n 2.50. It comes switched off, with sample company details and no saved credentials.

## Code and tests

| File | What is in it |
| --- | --- |
| [`workflow.json`](workflow.json) | The importable workflow (25 steps) |
| [`logic.js`](logic.js) | The functions inside the Code steps |
| [`test.js`](test.js) | 7 tests on fictional sample data, with mocked API answers |

```bash
npm install
npm test
```
