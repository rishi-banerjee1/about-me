+++
title = "Prompt Control Plane"
weight = 1
template = "projects/page.html"

[extra]
shortSummary = "Deterministic prompt governance for production LLM systems: score, route, enforce, and audit."
summary = "I score, route, enforce policy, lock configuration, and audit prompt decisions before a model call. The system ships as an npm package, MCP server, and GitHub Action."
audience = "AI product and platform teams operating LLM workflows where reliability and control cannot be optional."
value = "Moves prompt handling from ad hoc experimentation to a governed, inspectable production surface."
category = "Open-source project"
section = "ai"
year = 2026
order = 1
featured = false
detail = true
status = "flagship"
visibility = "public"
tags = ["TypeScript", "MCP", "npm", "GitHub Action", "Enterprise"]
metrics = ["20 MCP tools", "15 CLI commands", "Zero LLM calls inside"]
homepage = "https://getpcp.site/"
github = "https://github.com/rishi-banerjee1/prompt-control-plane"
npm = "https://www.npmjs.com/package/pcp-engine"
mcp_registry = "https://github.com/mcp/rishi-banerjee1/pcp-engine"
marketplace = "https://github.com/marketplace/actions/prompt-control-plane"
+++

## The problem

Most organizations now monitor models, versions, and tokens, but the prompt layer is still unmanaged text. That means no clear answer to basic governance questions: who changed this instruction, what risk did it introduce, and can the behavior be reproduced later?

## What I built

Prompt Control Plane is a deterministic governance layer for prompts. It adds structure before execution: risk scoring, policy enforcement, cross-provider routing, and a tamper-evident audit trail. It ships in three useful surfaces at once:

- an MCP server for AI-native workflows
- a CLI for local and CI usage
- a GitHub Action for pull-request quality gates

## Why it matters

I kept LLM calls out of the engine itself. Rules and policy checks run deterministically, so the team can inspect how a prompt decision was made and reproduce it later.

## Distribution

Prompt Control Plane is now fully open source under Apache 2.0.

- [Product site](https://getpcp.site/) with full documentation
- [GitHub MCP Registry](https://github.com/mcp/rishi-banerjee1/pcp-engine) to install the MCP server in a compatible client
- [npm package](https://www.npmjs.com/package/pcp-engine) for local and CI integration
- [GitHub Action](https://github.com/marketplace/actions/prompt-control-plane) for pull-request quality gates
