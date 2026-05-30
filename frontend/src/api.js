const BASE = '/api';

export async function fetchTransactions(params = {}) {
    const qs = new URLSearchParams();
    if (params.threshold != null) qs.set('threshold', params.threshold);
    if (params.min_score != null) qs.set('min_score', params.min_score);
    if (params.max_score != null) qs.set('max_score', params.max_score);
    if (params.card_id) qs.set('card_id', params.card_id);
    if (params.risk_label) qs.set('risk_label', params.risk_label);
    const url = qs.toString()
        ? `${BASE}/transactions?${qs}`
        : `${BASE}/transactions`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetchTransactions failed: ${res.status}`);
    return res.json();
}

export async function fetchTransaction(txId) {
    const res = await fetch(`${BASE}/transaction/${txId}`);
    if (!res.ok) throw new Error(`fetchTransaction failed: ${res.status}`);
    return res.json();
}

export async function fetchStats() {
    const res = await fetch(`${BASE}/stats`);
    if (!res.ok) throw new Error(`fetchStats failed: ${res.status}`);
    return res.json();
}

export async function postReview({txId, action, reviewerNote}) {
    const res = await fetch(`${BASE}/review`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            tx_id: txId,
            action,
            reviewer_note: reviewerNote,
        }),
    });
    if (!res.ok) throw new Error(`postReview failed: ${res.status}`);
    return res.json();
}

export async function postFeedback({txId, action}) {
    const res = await fetch(`${BASE}/feedback`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({tx_id: txId, action}),
    });
    if (!res.ok) throw new Error(`postFeedback failed: ${res.status}`);
    return res.json();
}

export async function fetchAudit() {
    const res = await fetch(`${BASE}/audit`);
    if (!res.ok) throw new Error(`fetchAudit failed: ${res.status}`);
    return res.json();
}

export function exportUrl() {
    return `${BASE}/export`;
}
