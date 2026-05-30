import {useCallback, useRef, useState} from 'react';

/**
 * useFeedbackLoop — maintains in-memory score adjustments after dismissals.
 *
 * On dismiss: finds all transactions sharing ≥2 reason_codes with the
 * dismissed transaction and decrements their display score by 8.
 * On undo: reverses the last adjustment batch.
 *
 * Exposes:
 *   getAdjustedScore(txId, baseScore)  → number
 *   applyDismiss(dismissedTx, allTxs)  → void
 *   undoLast()                         → void
 *   hasUndo                            → bool
 */
export function useFeedbackLoop() {
    // adjustments: Map<tx_id, cumulative_delta>
    const [adjustments, setAdjustments] = useState(new Map());
    // history of batches for undo
    const history = useRef([]);

    const getAdjustedScore = useCallback(
        (txId, baseScore) => {
            const delta = adjustments.get(txId) || 0;
            return Math.max(0, Math.min(100, baseScore + delta));
        },
        [adjustments],
    );

    const applyDismiss = useCallback((dismissedTx, allTxs) => {
        const dismissedCodes = new Set(dismissedTx.reason_codes || []);
        const batch = [];

        for (const tx of allTxs) {
            if (tx.transaction_id === dismissedTx.transaction_id) continue;
            const shared = (tx.reason_codes || []).filter((c) =>
                dismissedCodes.has(c),
            );
            if (shared.length >= 2) {
                batch.push(tx.transaction_id);
            }
        }

        if (batch.length === 0) return;

        setAdjustments((prev) => {
            const next = new Map(prev);
            for (const id of batch) {
                next.set(id, (next.get(id) || 0) - 8);
            }
            return next;
        });
        history.current.push(batch);
    }, []);

    const undoLast = useCallback(() => {
        const last = history.current.pop();
        if (!last) return;
        setAdjustments((prev) => {
            const next = new Map(prev);
            for (const id of last) {
                const cur = next.get(id) || 0;
                if (cur + 8 === 0) {
                    next.delete(id);
                } else {
                    next.set(id, cur + 8);
                }
            }
            return next;
        });
    }, []);

    const hasUndo = history.current.length > 0;

    return {getAdjustedScore, applyDismiss, undoLast, hasUndo};
}
