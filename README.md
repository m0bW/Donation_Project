# SevaSetu — Community Item Donation & Volunteer Coordination (AWS Hackathon)

A mobile-first web application for India (demo seed in **Hyderabad**) connecting **donors** giving unused household items (`clothes`, `books`, `toys`, `stationery`, `blankets`, `utensils`), **verified 18+ volunteers** offering delivery or time, and **verified orphanages/organisations** posting needs.

> **Strictly no money, cooked food, or medicines. No photos of children or government ID numbers.**

---

## Documentation & Planning

- [Architecture & Security Specification](docs/ARCHITECTURE.md)
- [48-Hour Hackathon Roadmap (Flows 1–8, SHOULD, STRETCH)](docs/ROADMAP.md)
- [Phase 1 Implementation Plan](docs/PHASE_1_IMPLEMENTATION_PLAN.md)

---

## Tech Stack

- **Frontend:** React + TypeScript + Vite + Tailwind CSS (mobile-first)
- **Cloud Backend (`ap-south-1`):** AWS Amplify Gen 2 (Cognito email sign-in & groups, AppSync GraphQL, DynamoDB conditional writes, Private S3, Lambda)
- **AWS AI & Geo Services:**
  - Amazon Bedrock Converse API (`BEDROCK_MODEL_ID=apac.amazon.nova-lite-v1:0`)
  - Amazon Rekognition (`DetectModerationLabels`)
  - Amazon Location Service v2 (Maps, Places, Routes)
  - Amazon EventBridge Scheduler (pickup timeouts)
  - Stretch: Amazon Transcribe & Amazon SES
- **Local Development Mode:** Local HTTP Dev Server (`local-server/`) mirroring all server-side authorization rules, conditional writes, hashed custody codes, and Hyderabad demo data without requiring an active AWS account during early development.

---

## Setup, Deploy, Teardown & Demo Script

*(Detailed commands, AWS Budgets setup, `ampx` deployment steps, teardown steps, and the 3-minute demo script will be expanded as each phase lands.)*
