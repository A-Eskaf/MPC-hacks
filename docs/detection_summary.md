# Detection Summary

## Model behavior

- Scoring is pure algorithmic and distribution-calibrated.
- Flagging is cutoff-based using score-shape elbow + hard floor.
- Final flagged count is an output of data shape, not an input target.

## Signal families

- Amount anomaly
- Device/IP reuse
- Card velocity
- Geo anomaly
- Merchant burst
- Sequence-pattern features

## Context surfaces

For each transaction, supporting context is attached for:

- Card
- Device
- IP
- Merchant
- Timeline (+/-30m)

Each context includes before/after slices for analyst display.

## Feedback loop

Session-only feedback behavior:

- Dismiss -> deprioritise similar flagged transactions
- Escalate -> prioritise similar flagged transactions
- Undo -> reverse latest local adjustment and remove latest audit review entry

## Limits

- In-memory review/audit state resets on restart
- Batch CSV source only
- No model training or persistent learning state
