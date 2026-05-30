# Product Requirements Document — Fraud Hunter

## Problem

Fraud analysts need fast triage tooling that explains why each transaction is risky, supports rapid keyboard-first review, and adapts to analyst feedback without retraining a model.

## Users

- Fraud Analyst
- Fraud Manager

## Product goals

1. Prioritise risky transactions based on data-derived signals.
2. Explain every flagged decision with numeric, human-readable reasons.
3. Keep all filtering/search/sorting server-side for deterministic behavior.
4. Support analyst feedback loops (deprioritise/prioritise similar cases).
5. Provide complete auditability and export.

## Success metrics

- Deterministic scoring for same input dataset
- Zero temporal leakage in scoring (future events do not alter past scores)
- Every flagged transaction includes reason codes plus numeric reason strings
- P95 API response under 200ms for dataset-scale queries
- Keyboard-only completion of review workflow

## Non-goals

- ML model training or prediction
- Persistent reviewer auth/session storage
- Streaming ingestion
- Multi-tenant RBAC

## Constraints

- CSV input source
- FastAPI backend + static frontend served from same process
- Algorithmic scoring only
- Threshold calibration from distributions, never from expected fraud percentage
