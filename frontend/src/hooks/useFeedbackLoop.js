import {useCallback, useMemo, useState} from 'react';

function riskLabelFor(score) {
    if (score >= 75) return 'critical';
    if (score >= 55) return 'high';
    if (score >= 35) return 'review';
    return 'low';
}

export function useFeedbackLoop(transactions) {
    const [adjustments, setAdjustments] = useState(() => new Map());
    const [history, setHistory] = useState([]);

    const txById = useMemo(() => {
        const idx = new Map();
        for (const tx of transactions || []) {
            idx.set(tx.transaction_id, tx);
        }
        return idx;
    }, [transactions]);

    const getDisplayScore = useCallback(
        (txId, baseScore) => {
            const delta = adjustments.get(txId) || 0;
            return Math.max(0, Math.min(100, Number(baseScore) + delta));
        },
        [adjustments],
    );

    const getDisplayRiskLabel = useCallback(
        (txId, baseScore) => riskLabelFor(getDisplayScore(txId, baseScore)),
        [getDisplayScore],
    );

    const submitAction = useCallback(
        (txId, action) => {
            const pivot = txById.get(txId);
            if (!pivot) return {affected_count: 0, affected_tx_ids: []};

            if (!['dismiss', 'escalate'].includes(action)) {
                setHistory((prev) => [...prev, {txId, action, deltas: []}]);
                return {affected_count: 0, affected_tx_ids: []};
            }

            const pivotCodes = new Set(pivot.reason_codes || []);
            const deltas = [];
            const affectedIds = [];
            const deltaValue = action === 'dismiss' ? -8 : 5;

            for (const tx of transactions || []) {
                if (tx.transaction_id === txId) continue;
                if (!tx.is_flagged) continue;
                const shared = (tx.reason_codes || []).filter((c) =>
                    pivotCodes.has(c),
                );
                if (shared.length >= 2) {
                    deltas.push({txId: tx.transaction_id, delta: deltaValue});
                    affectedIds.push(tx.transaction_id);
                }
            }

            if (deltas.length > 0) {
                setAdjustments((prev) => {
                    const next = new Map(prev);
                    for (const d of deltas) {
                        next.set(d.txId, (next.get(d.txId) || 0) + d.delta);
                    }
                    return next;
                });
            }

            setHistory((prev) => [...prev, {txId, action, deltas}]);
            return {
                affected_count: affectedIds.length,
                affected_tx_ids: affectedIds,
            };
        },
        [transactions, txById],
    );

    const undoLast = useCallback(() => {
        if (history.length === 0) return;
        const last = history[history.length - 1];

        if (last.deltas.length) {
            setAdjustments((prev) => {
                const next = new Map(prev);
                for (const d of last.deltas) {
                    const current = next.get(d.txId) || 0;
                    const reverted = current - d.delta;
                    if (reverted === 0) next.delete(d.txId);
                    else next.set(d.txId, reverted);
                }
                return next;
            });
        }

        setHistory((prev) => prev.slice(0, -1));
    }, [history]);

    return {
        getDisplayScore,
        getDisplayRiskLabel,
        submitAction,
        undoLast,
        canUndo: history.length > 0,
    };
}
